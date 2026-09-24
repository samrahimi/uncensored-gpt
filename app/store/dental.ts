import { nanoid } from "nanoid";
import { StoreKey } from "@/app/constant";
import { createPersistStore } from "@/app/utils/store";
import { compressImage, removeImage, uploadImage } from "@/app/utils/chat";
import { consultRadiologist } from "@/app/components/dental/radiologist";
import type {
  ConsultMessage,
  DentalImage,
  Study,
  StudyContext,
  ToothNotation,
} from "@/app/components/dental/types";

const MAX_STUDIES = 30;

const EMPTY_CONTEXT: StudyContext = {
  age: "",
  complaint: "",
  history: "",
  filmHint: "auto",
};

// in-flight requests, keyed by study id (not persisted)
const controllers: Record<string, AbortController> = {};

/**
 * Keep the original file when the service-worker cache is available so the
 * viewer shows full resolution; otherwise fall back to a large data URL.
 */
async function storeImage(file: File): Promise<DentalImage> {
  const url =
    typeof window !== "undefined" && window._SW_ENABLED
      ? await uploadImage(file)
      : await compressImage(file, 1_500_000);
  return { id: nanoid(), url, name: file.name };
}

function message(role: ConsultMessage["role"], content = ""): ConsultMessage {
  return {
    id: nanoid(),
    role,
    content,
    date: Date.now(),
    streaming: role === "assistant",
  };
}

const DEFAULT_DENTAL_STATE = {
  studies: [] as Study[],
  currentId: "" as string,
  notation: "universal" as ToothNotation,
  model: "",
  providerName: "",
};

export const useDentalStore = createPersistStore(
  DEFAULT_DENTAL_STATE,
  (set, _get) => {
    function get() {
      return { ..._get(), ...methods };
    }

    function patchStudy(id: string, patch: (study: Study) => Study) {
      set({
        studies: get().studies.map((s) => (s.id === id ? patch(s) : s)),
      });
    }

    function patchMessage(
      studyId: string,
      messageId: string,
      patch: Partial<ConsultMessage>,
    ) {
      patchStudy(studyId, (s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.id === messageId ? { ...m, ...patch } : m,
        ),
      }));
    }

    /** Stream the model's answer into a fresh assistant message. */
    function streamAnswer(studyId: string) {
      const study = get().getStudy(studyId);
      if (!study) return;

      const reply = message("assistant");
      const pending = { ...study, messages: [...study.messages] };
      patchStudy(studyId, (s) => ({ ...s, messages: [...s.messages, reply] }));

      consultRadiologist(pending, get().notation, {
        onUpdate: (content) => patchMessage(studyId, reply.id, { content }),
        onFinish: (content) => {
          delete controllers[studyId];
          patchMessage(studyId, reply.id, { content, streaming: false });
        },
        onError: (err) => {
          delete controllers[studyId];
          const current = get()
            .getStudy(studyId)
            ?.messages.find((m) => m.id === reply.id);
          patchMessage(studyId, reply.id, {
            content: `${current?.content ?? ""}\n\n**Error:** ${err.message}`,
            streaming: false,
            error: true,
          });
        },
        onController: (controller) => (controllers[studyId] = controller),
      });
    }

    const methods = {
      currentStudy(): Study | undefined {
        return get().studies.find((s) => s.id === get().currentId);
      },

      getStudy(id: string) {
        return get().studies.find((s) => s.id === id);
      },

      select(id: string) {
        set({ currentId: id });
      },

      /** Start an empty study (a draft until it has been read). */
      newStudy() {
        const study: Study = {
          id: nanoid(),
          title: "",
          createdAt: Date.now(),
          images: [],
          context: { ...EMPTY_CONTEXT },
          model: get().model,
          providerName: get().providerName,
          messages: [],
        };
        set({
          studies: [study, ...get().studies].slice(0, MAX_STUDIES),
          currentId: study.id,
        });
        return study;
      },

      async addImages(studyId: string, files: File[]) {
        const images = await Promise.all(files.map(storeImage));
        patchStudy(studyId, (s) => ({
          ...s,
          title: s.title || images[0]?.name.replace(/\.[^.]+$/, "") || "",
          images: [...s.images, ...images],
        }));
      },

      removeImage(studyId: string, imageId: string) {
        const image = get()
          .getStudy(studyId)
          ?.images.find((i) => i.id === imageId);
        if (image?.url.startsWith("/api/cache")) removeImage(image.url);
        patchStudy(studyId, (s) => ({
          ...s,
          images: s.images.filter((i) => i.id !== imageId),
        }));
      },

      updateContext(studyId: string, context: Partial<StudyContext>) {
        patchStudy(studyId, (s) => ({
          ...s,
          context: { ...s.context, ...context },
        }));
      },

      deleteStudy(id: string) {
        const study = get().getStudy(id);
        controllers[id]?.abort();
        study?.images.forEach((img) => {
          if (img.url.startsWith("/api/cache")) removeImage(img.url);
        });
        const studies = get().studies.filter((s) => s.id !== id);
        set({
          studies,
          currentId:
            get().currentId === id ? studies[0]?.id ?? "" : get().currentId,
        });
      },

      setNotation(notation: ToothNotation) {
        set({ notation });
      },

      setModel(model: string, providerName: string) {
        set({ model, providerName });
        // an unread draft follows the reader choice
        const current = get().currentStudy();
        if (current && current.messages.length === 0) {
          patchStudy(current.id, (s) => ({ ...s, model, providerName }));
        }
      },

      /** Run (or re-run) the initial read, discarding any consult thread. */
      read(studyId: string) {
        controllers[studyId]?.abort();
        patchStudy(studyId, (s) => ({
          ...s,
          model: get().model || s.model,
          providerName: get().providerName || s.providerName,
          messages: [],
        }));
        streamAnswer(studyId);
      },

      ask(studyId: string, question: string) {
        const text = question.trim();
        if (!text || get().isBusy(studyId)) return;
        const q = { ...message("user", text), streaming: false };
        patchStudy(studyId, (s) => ({ ...s, messages: [...s.messages, q] }));
        streamAnswer(studyId);
      },

      stop(studyId: string) {
        controllers[studyId]?.abort();
        delete controllers[studyId];
      },

      isBusy(studyId: string) {
        return !!get()
          .getStudy(studyId)
          ?.messages.some((m) => m.streaming);
      },
    };

    return methods;
  },
  {
    name: StoreKey.Dental,
    version: 1,
    // data-URL images are too big for localStorage; only cache URLs persist
    partialize: (state: typeof DEFAULT_DENTAL_STATE) => ({
      ...state,
      studies: state.studies.map((s) => ({
        ...s,
        images: s.images.map((img) =>
          img.url.startsWith("data:") ? { ...img, url: "" } : img,
        ),
        messages: s.messages.map((m) => ({ ...m, streaming: false })),
      })),
    }),
  } as any,
);
