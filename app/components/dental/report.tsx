import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import styles from "./dental.module.scss";
import LoadingIcon from "@/app/icons/three-dots.svg";
import { copyToClipboard } from "@/app/utils";
import { stripReportBlock } from "./radiologist";
import type { ConsultMessage, DentalReport, Severity } from "./types";

export const Markdown = dynamic(
  async () => (await import("@/app/components/markdown")).Markdown,
  { loading: () => <LoadingIcon /> },
);

export const SEVERITY_LABEL: Record<Severity, string> = {
  urgent: "Urgent",
  attention: "Treat / work up",
  monitor: "Monitor",
  normal: "Benign",
};

export function SeverityTally(props: { report: DentalReport }) {
  const counts = props.report.findings.reduce(
    (acc, f) => ({ ...acc, [f.severity]: (acc[f.severity] ?? 0) + 1 }),
    {} as Partial<Record<Severity, number>>,
  );
  const order: Severity[] = ["urgent", "attention", "monitor", "normal"];
  const total = props.report.findings.length || 1;
  return (
    <div className={styles.tally}>
      <div className={styles.tallyBar}>
        {order.map(
          (s) =>
            counts[s] && (
              <span
                key={s}
                className={styles[s]}
                style={{ flexGrow: counts[s]! / total }}
              />
            ),
        )}
      </div>
      <div className={styles.tallyLegend}>
        {order.map(
          (s) =>
            counts[s] && (
              <span key={s}>
                <i className={styles[s]} />
                {counts[s]} {SEVERITY_LABEL[s].toLowerCase()}
              </span>
            ),
        )}
        {!props.report.findings.length && <span>No findings</span>}
      </div>
    </div>
  );
}

/** Plain-text version for the clipboard / charting. */
function reportToText(report: DentalReport, dictation: string) {
  const lines = [
    `IMPRESSION: ${report.impression}`,
    "",
    "FINDINGS:",
    ...report.findings.map(
      (f) =>
        `${f.id}. [${SEVERITY_LABEL[f.severity]}] ${f.tooth} — ${f.title}: ${
          f.detail
        } (confidence: ${f.confidence})`,
    ),
    "",
    "RECOMMENDATIONS:",
    ...report.recommendations.map((r) => `- ${r}`),
    "",
    "---",
    dictation,
  ];
  return lines.join("\n");
}

export function ReportView(props: {
  read?: ConsultMessage;
  report?: DentalReport;
  activeFinding?: number;
  onSelectFinding: (id?: number) => void;
  onReread: () => void;
  onStop: () => void;
}) {
  const { read, report, activeFinding } = props;
  const [showDictation, setShowDictation] = useState(false);
  const activeRef = useRef<HTMLLIElement>(null);
  const dictation = stripReportBlock(read?.content ?? "");

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeFinding]);

  if (read?.streaming) {
    return (
      <div className={styles.reportScroll}>
        <div className={styles.readingBanner}>
          <span className={styles.pulse} /> Reading films…
          <button onClick={props.onStop}>Stop</button>
        </div>
        {dictation ? (
          <Markdown content={dictation} loading={false} />
        ) : (
          <p className={styles.hint}>
            Checking projection and quality, then working tooth by tooth.
          </p>
        )}
      </div>
    );
  }

  if (!report) {
    // no structured summary (error, stop, or a model that ignored the format)
    return (
      <div className={styles.reportScroll}>
        {dictation ? (
          <Markdown content={dictation} loading={false} />
        ) : (
          <p className={styles.hint}>No read yet.</p>
        )}
        <div className={styles.reportActions}>
          <button onClick={props.onReread}>Read again</button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.reportScroll}>
      <section className={styles.impression}>
        <h3>Impression</h3>
        <p>{report.impression}</p>
        <SeverityTally report={report} />
      </section>

      {report.findings.length > 0 && (
        <section>
          <h3>Findings</h3>
          <ol className={styles.findings}>
            {report.findings.map((f) => (
              <li
                key={f.id}
                ref={f.id === activeFinding ? activeRef : undefined}
                className={`${styles.finding} ${
                  f.id === activeFinding ? styles.active : ""
                }`}
                onClick={() =>
                  props.onSelectFinding(
                    f.id === activeFinding ? undefined : f.id,
                  )
                }
              >
                <span className={`${styles.badge} ${styles[f.severity]}`}>
                  {f.id}
                </span>
                <div>
                  <header>
                    <code>{f.tooth || "—"}</code>
                    <strong>{f.title}</strong>
                  </header>
                  <p>{f.detail}</p>
                  <footer>
                    <span className={styles[f.severity]}>
                      {SEVERITY_LABEL[f.severity]}
                    </span>
                    <span>{f.category}</span>
                    <span>{f.confidence} confidence</span>
                    {!f.location && <span>not localised</span>}
                  </footer>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {report.recommendations.length > 0 && (
        <section>
          <h3>Recommendations</h3>
          <ul className={styles.recs}>
            {report.recommendations.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <button
          className={styles.disclosure}
          onClick={() => setShowDictation(!showDictation)}
        >
          {showDictation ? "▾" : "▸"} Full dictation
        </button>
        {showDictation && <Markdown content={dictation} loading={false} />}
      </section>

      <div className={styles.reportActions}>
        <button
          onClick={() => copyToClipboard(reportToText(report, dictation))}
        >
          Copy report
        </button>
        <button onClick={props.onReread}>Read again</button>
      </div>
    </div>
  );
}
