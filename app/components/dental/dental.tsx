import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import styles from "./dental.module.scss";
import { IconButton } from "@/app/components/button";
import { showConfirm, showToast } from "@/app/components/ui-lib";
import ReturnIcon from "@/app/icons/return.svg";
import { Path } from "@/app/constant";
import { isVisionModel, useMobileScreen } from "@/app/utils";
import { useAllModels } from "@/app/utils/hooks";
import { useDentalStore } from "@/app/store/dental";
import { FilmViewer, ToothGlyph } from "./viewer";
import { ReportView, SeverityTally } from "./report";
import { Consult } from "./consult";
import { latestReport, PREFERRED_MODELS } from "./radiologist";
import type { FilmHint, Study, ToothNotation } from "./types";

const FILM_HINTS: FilmHint[] = [
  "auto",
  "bitewing",
  "periapical",
  "panoramic",
  "full-mouth series",
  "cephalometric",
  "CBCT slice",
];

/** Vision-capable models the user can actually call, plus a default pick. */
function useReaders() {
  const all = useAllModels();
  return useMemo(() => {
    const readers = all.filter((m) => m.available && isVisionModel(m.name));
    const preferred =
      PREFERRED_MODELS.map((name) => readers.find((m) => m.name === name)).find(
        Boolean,
      ) ?? readers[0];
    return { readers, preferred };
  }, [all]);
}

export function DentalRadiologist() {
  const navigate = useNavigate();
  const isMobile = useMobileScreen();
  const store = useDentalStore();
  const study = store.currentStudy();
  const { readers, preferred } = useReaders();

  const [tab, setTab] = useState<"report" | "consult">("report");
  const [activeFinding, setActiveFinding] = useState<number>();
  const [showRail, setShowRail] = useState(false);

  // pick a default reader once models are known
  useEffect(() => {
    const valid = readers.some(
      (m) =>
        m.name === store.model &&
        m.provider?.providerName === store.providerName,
    );
    if (!valid && preferred) {
      store.setModel(preferred.name, preferred.provider?.providerName ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readers, preferred]);

  // always land on a study
  useEffect(() => {
    if (!study) {
      const draft = store.studies.find((s) => s.messages.length === 0);
      draft ? store.select(draft.id) : store.newStudy();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [study?.id]);

  useEffect(() => {
    setActiveFinding(undefined);
    setTab("report");
    setShowRail(false);
  }, [study?.id]);

  if (!study) return null;

  const read = study.messages[0];
  const thread = study.messages.slice(1);
  const report = latestReport(study.messages);
  const busy = study.messages.some((m) => m.streaming);
  const isDraft = study.messages.length === 0;

  const addFiles = async (files: File[]) => {
    try {
      await store.addImages(study.id, files);
    } catch (e) {
      showToast("Couldn't load that image");
    }
  };

  const startRead = () => {
    if (!store.model) {
      showToast("No vision model available — add an API key in Settings");
      return;
    }
    setTab("report");
    store.read(study.id);
  };

  const reread = async () => {
    if (
      thread.length === 0 ||
      (await showConfirm("Read again? This clears the consult thread."))
    ) {
      startRead();
    }
  };

  const newStudy = () => {
    const draft = store.studies.find(
      (s) => s.messages.length === 0 && s.images.length === 0,
    );
    draft ? store.select(draft.id) : store.newStudy();
  };

  return (
    <div className={styles.dental}>
      <header className={styles.topbar}>
        <IconButton
          icon={<ReturnIcon />}
          bordered
          title="Back to chat"
          onClick={() => navigate(Path.Home)}
        />
        <div className={styles.brand}>
          <ToothGlyph size={22} />
          <div>
            <h1>Radiologist</h1>
            <span>Dental imaging read &amp; consult</span>
          </div>
        </div>
        <div className={styles.controls}>
          {isMobile && (
            <button
              className={styles.ghost}
              onClick={() => setShowRail(!showRail)}
            >
              Studies ({store.studies.filter((s) => s.images.length).length})
            </button>
          )}
          <Segmented<ToothNotation>
            value={store.notation}
            options={[
              ["universal", "Universal"],
              ["fdi", "FDI"],
            ]}
            onChange={store.setNotation}
            title="Tooth numbering"
          />
          <select
            className={styles.modelSelect}
            value={`${store.model}@${store.providerName}`}
            onChange={(e) => {
              const [model, provider] = e.target.value.split("@");
              store.setModel(model, provider);
            }}
            title="Reading model"
          >
            {readers.length === 0 && (
              <option value="@">No vision models</option>
            )}
            {readers.map((m) => (
              <option
                key={`${m.name}@${m.provider?.providerName}`}
                value={`${m.name}@${m.provider?.providerName}`}
              >
                {m.displayName ?? m.name} · {m.provider?.providerName}
              </option>
            ))}
          </select>
        </div>
      </header>

      <aside
        className={`${styles.rail} ${showRail ? styles.railOpen : ""}`}
        onClick={(e) => e.target === e.currentTarget && setShowRail(false)}
      >
        <div className={styles.railInner}>
          <button className={styles.newStudy} onClick={newStudy}>
            + New study
          </button>
          <StudyList
            studies={store.studies}
            currentId={study.id}
            onSelect={store.select}
            onDelete={async (id) => {
              if (await showConfirm("Delete this study and its films?")) {
                store.deleteStudy(id);
              }
            }}
          />
        </div>
      </aside>

      <FilmViewer
        images={study.images}
        report={report}
        activeFinding={activeFinding}
        onSelectFinding={(id) => {
          setActiveFinding(id);
          if (id) setTab("report");
        }}
        onAddFiles={isDraft ? addFiles : undefined}
        onRemoveImage={
          isDraft ? (id) => store.removeImage(study.id, id) : undefined
        }
        busy={!!read?.streaming}
      />

      <section className={styles.panel}>
        {isDraft ? (
          <Intake
            study={study}
            ready={study.images.length > 0 && !!store.model}
            onChange={(ctx) => store.updateContext(study.id, ctx)}
            onRead={startRead}
          />
        ) : (
          <>
            <nav className={styles.tabs}>
              <button
                className={tab === "report" ? styles.on : ""}
                onClick={() => setTab("report")}
              >
                Report
              </button>
              <button
                className={tab === "consult" ? styles.on : ""}
                onClick={() => setTab("consult")}
                disabled={!!read?.streaming}
              >
                Consult
                {thread.length > 0 && <em>{Math.ceil(thread.length / 2)}</em>}
              </button>
              <span className={styles.reader}>{study.model}</span>
            </nav>
            {tab === "report" ? (
              <ReportView
                read={read}
                report={report}
                activeFinding={activeFinding}
                onSelectFinding={setActiveFinding}
                onReread={reread}
                onStop={() => store.stop(study.id)}
              />
            ) : (
              <Consult
                messages={thread}
                report={report}
                busy={busy}
                onAsk={(q) => store.ask(study.id, q)}
                onStop={() => store.stop(study.id)}
              />
            )}
          </>
        )}
        <p className={styles.fineprint}>
          AI read for decision support — correlate clinically before treating.
        </p>
      </section>
    </div>
  );
}

function Intake(props: {
  study: Study;
  ready: boolean;
  onChange: (ctx: Partial<Study["context"]>) => void;
  onRead: () => void;
}) {
  const { context, images } = props.study;
  return (
    <div className={styles.intake}>
      <h2>New study</h2>
      <p className={styles.hint}>
        Add one or more films on the left, give whatever history you have, and
        the radiologist will dictate a read you can question afterwards.
      </p>

      <label>
        <span>Film type</span>
        <div className={styles.hintChips}>
          {FILM_HINTS.map((h) => (
            <button
              key={h}
              className={context.filmHint === h ? styles.on : ""}
              onClick={() => props.onChange({ filmHint: h })}
            >
              {h === "auto" ? "Detect" : h}
            </button>
          ))}
        </div>
      </label>
      <label>
        <span>Patient age</span>
        <input
          value={context.age}
          placeholder="e.g. 34"
          onChange={(e) => props.onChange({ age: e.target.value })}
        />
      </label>
      <label>
        <span>Reason for films</span>
        <textarea
          rows={2}
          value={context.complaint}
          placeholder="e.g. sensitivity to cold lower left, routine recall"
          onChange={(e) => props.onChange({ complaint: e.target.value })}
        />
      </label>
      <label>
        <span>Relevant history</span>
        <textarea
          rows={2}
          value={context.history}
          placeholder="Prior treatment, meds, smoking, diabetes…"
          onChange={(e) => props.onChange({ history: e.target.value })}
        />
      </label>

      <button
        className={styles.primary}
        disabled={!props.ready}
        onClick={props.onRead}
      >
        {images.length === 0
          ? "Add a film to begin"
          : `Read ${images.length} film${images.length > 1 ? "s" : ""}`}
      </button>
    </div>
  );
}

function StudyList(props: {
  studies: Study[];
  currentId: string;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const studies = props.studies.filter(
    (s) => s.images.length > 0 || s.id === props.currentId,
  );
  return (
    <ul className={styles.studies}>
      {studies.map((s) => {
        const latest = latestReport(s.messages);
        return (
          <li
            key={s.id}
            className={s.id === props.currentId ? styles.current : ""}
            onClick={() => props.onSelect(s.id)}
          >
            <div className={styles.studyThumb}>
              {s.images[0]?.url ? <img src={s.images[0].url} alt="" /> : null}
              {s.images.length > 1 && <em>{s.images.length}</em>}
            </div>
            <div className={styles.studyMeta}>
              <strong>{s.title || "Untitled study"}</strong>
              <span>
                {new Date(s.createdAt).toLocaleDateString()} ·{" "}
                {s.messages.length ? latest?.modality ?? "read" : "draft"}
              </span>
              {latest && <SeverityTally report={latest} />}
            </div>
            <button
              className={styles.del}
              title="Delete study"
              onClick={(e) => {
                e.stopPropagation();
                props.onDelete(s.id);
              }}
            >
              ×
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Segmented<T extends string>(props: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  title?: string;
}) {
  return (
    <div className={styles.segmented} title={props.title}>
      {props.options.map(([v, label]) => (
        <button
          key={v}
          className={props.value === v ? styles.on : ""}
          onClick={() => props.onChange(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
