import React, { useEffect, useRef, useState } from "react";
import styles from "./dental.module.scss";
import { Markdown } from "./report";
import { stripReportBlock } from "./radiologist";
import type { ConsultMessage, DentalReport } from "./types";

function suggestions(report?: DentalReport) {
  const top = report?.findings[0];
  return [
    top && `How sure are you about ${top.tooth || "finding 1"}?`,
    "Explain this read in plain language",
    "What should be treated first?",
    "What would a follow-up film need to show?",
    top &&
      top.severity !== "normal" &&
      `What happens if ${top.tooth} is left alone?`,
  ].filter(Boolean) as string[];
}

export function Consult(props: {
  messages: ConsultMessage[];
  report?: DentalReport;
  busy: boolean;
  onAsk: (q: string) => void;
  onStop: () => void;
}) {
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const last = props.messages[props.messages.length - 1];

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [props.messages.length, last?.content]);

  const send = (text = draft) => {
    if (!text.trim() || props.busy) return;
    props.onAsk(text);
    setDraft("");
  };

  return (
    <div className={styles.consult}>
      <div className={styles.thread}>
        {props.messages.length === 0 && (
          <p className={styles.hint}>
            Ask about any finding, a tooth, treatment options, or what the
            radiologist would want to see next. The films stay in context.
          </p>
        )}
        {props.messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className={styles.question}>
              {m.content}
            </div>
          ) : (
            <div
              key={m.id}
              className={`${styles.answer} ${m.error ? styles.error : ""}`}
            >
              <Markdown
                content={stripReportBlock(m.content) || "…"}
                loading={m.streaming && !m.content}
              />
              {!m.streaming && m.content.includes("<structured_report>") && (
                <span className={styles.revised}>Report revised</span>
              )}
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>

      {!props.busy && (
        <div className={styles.chips}>
          {suggestions(props.report).map((s) => (
            <button key={s} onClick={() => send(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <div className={styles.composer}>
        <textarea
          rows={2}
          value={draft}
          placeholder="Ask the radiologist…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              send();
            }
          }}
        />
        {props.busy ? (
          <button className={styles.secondary} onClick={props.onStop}>
            Stop
          </button>
        ) : (
          <button disabled={!draft.trim()} onClick={() => send()}>
            Ask
          </button>
        )}
      </div>
    </div>
  );
}
