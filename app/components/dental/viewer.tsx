import React, { useEffect, useRef, useState } from "react";
import styles from "./dental.module.scss";
import type { DentalFinding, DentalImage, DentalReport } from "./types";

const ACCEPT = "image/*,.heic,.heif";

export function pickFiles(onFiles: (files: File[]) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ACCEPT;
  input.multiple = true;
  input.onchange = () => onFiles(Array.from(input.files ?? []));
  input.click();
}

function imageFiles(list: FileList | null) {
  return Array.from(list ?? []).filter(
    (f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name),
  );
}

interface Adjust {
  brightness: number;
  contrast: number;
  invert: boolean;
}
const NEUTRAL: Adjust = { brightness: 100, contrast: 100, invert: false };

export function FilmViewer(props: {
  images: DentalImage[];
  report?: DentalReport;
  activeFinding?: number;
  onSelectFinding: (id?: number) => void;
  onAddFiles?: (files: File[]) => void;
  onRemoveImage?: (id: string) => void;
  busy?: boolean;
}) {
  const { images, report, activeFinding, onSelectFinding, onAddFiles } = props;
  const [index, setIndex] = useState(0);
  const [adjust, setAdjust] = useState<Adjust>(NEUTRAL);
  const [markers, setMarkers] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOver, setDragOver] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const image = images[Math.min(index, images.length - 1)];
  const findings = (report?.findings ?? []).filter(
    (f) => f.image === index + 1 && f.location,
  );

  // follow the selected finding onto its film
  useEffect(() => {
    const f = report?.findings.find((f) => f.id === activeFinding);
    if (f && f.image - 1 !== index && f.image <= images.length) {
      setIndex(f.image - 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFinding]);

  useEffect(() => {
    if (index >= images.length) setIndex(Math.max(0, images.length - 1));
  }, [images.length, index]);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = imageFiles(e.dataTransfer.files);
    if (files.length && onAddFiles) onAddFiles(files);
  };

  const dropProps = onAddFiles
    ? {
        onDragOver: (e: React.DragEvent) => {
          e.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop,
      }
    : {};

  if (!image) {
    return (
      <section
        className={`${styles.lightbox} ${dragOver ? styles.dragging : ""}`}
        {...dropProps}
      >
        <button
          className={styles.dropzone}
          onClick={() => onAddFiles && pickFiles(onAddFiles)}
        >
          <ToothGlyph />
          <strong>Drop radiographs here</strong>
          <span>
            Bitewings, periapicals, panoramics, cephs or CBCT slices. JPG, PNG
            or HEIC — export DICOM to an image first.
          </span>
          <em>or click to browse</em>
        </button>
      </section>
    );
  }

  const filter = `brightness(${adjust.brightness}%) contrast(${
    adjust.contrast
  }%) ${adjust.invert ? "invert(1)" : ""}`;

  return (
    <section
      className={`${styles.lightbox} ${dragOver ? styles.dragging : ""}`}
      {...dropProps}
    >
      <div
        className={styles.stage}
        onWheel={(e) => {
          const next = Math.min(
            6,
            Math.max(1, zoom * (e.deltaY < 0 ? 1.1 : 0.9)),
          );
          setZoom(next);
          if (next === 1) setPan({ x: 0, y: 0 });
        }}
        onPointerDown={(e) => {
          if (zoom === 1) return;
          drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current)
            setPan({
              x: e.clientX - drag.current.x,
              y: e.clientY - drag.current.y,
            });
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={resetView}
        style={{ cursor: zoom > 1 ? "grab" : "default" }}
      >
        {image.url ? (
          <div
            className={styles.film}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            <img
              src={image.url}
              alt={image.name}
              style={{ filter }}
              draggable={false}
            />
            {markers &&
              findings.map((f) => (
                <Marker
                  key={f.id}
                  finding={f}
                  active={f.id === activeFinding}
                  scale={zoom}
                  onClick={() =>
                    onSelectFinding(f.id === activeFinding ? undefined : f.id)
                  }
                />
              ))}
          </div>
        ) : (
          <p className={styles.missing}>
            This film wasn&apos;t kept after reload (browser storage is too
            small for full-size images without the offline cache). Add it again
            to re-read.
          </p>
        )}
        {props.busy && <div className={styles.scanline} />}
      </div>

      {/* DICOM-style annotations; the side labels truncate rather than overlap */}
      <div className={styles.filmbar}>
        <div className={styles.annot}>
          FILM {index + 1}/{images.length}
          <br />
          {image.name}
        </div>
        <div className={styles.tools}>
          <label title="Brightness">
            <span>B</span>
            <input
              type="range"
              min={40}
              max={220}
              value={adjust.brightness}
              onChange={(e) =>
                setAdjust({ ...adjust, brightness: +e.target.value })
              }
            />
          </label>
          <label title="Contrast">
            <span>C</span>
            <input
              type="range"
              min={40}
              max={300}
              value={adjust.contrast}
              onChange={(e) =>
                setAdjust({ ...adjust, contrast: +e.target.value })
              }
            />
          </label>
          <button
            className={adjust.invert ? styles.on : ""}
            onClick={() => setAdjust({ ...adjust, invert: !adjust.invert })}
            title="Invert"
          >
            INV
          </button>
          {report && (
            <button
              className={markers ? styles.on : ""}
              onClick={() => setMarkers(!markers)}
              title="Show finding markers"
            >
              MKR
            </button>
          )}
          <button
            onClick={() => {
              setAdjust(NEUTRAL);
              resetView();
            }}
            title="Reset view"
          >
            RST
          </button>
        </div>
        <div className={`${styles.annot} ${styles.right}`}>
          {report?.modality.toUpperCase()}
          <br />
          {report?.quality}
        </div>
      </div>
      <div className={`${styles.corner} ${styles.br}`}>
        {Math.round(zoom * 100)}%{zoom > 1 && " · dbl-click to fit"}
      </div>

      {(images.length > 1 || onAddFiles) && (
        <div className={styles.strip}>
          {images.map((img, i) => (
            <div
              key={img.id}
              className={`${styles.thumb} ${i === index ? styles.current : ""}`}
            >
              <button onClick={() => setIndex(i)} title={img.name}>
                {img.url ? <img src={img.url} alt="" /> : <span>?</span>}
                <i>{i + 1}</i>
              </button>
              {props.onRemoveImage && (
                <button
                  className={styles.remove}
                  onClick={() => props.onRemoveImage!(img.id)}
                  title="Remove film"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {onAddFiles && (
            <button
              className={styles.addFilm}
              onClick={() => pickFiles(onAddFiles)}
              title="Add films"
            >
              +
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Marker(props: {
  finding: DentalFinding;
  active: boolean;
  scale: number;
  onClick: () => void;
}) {
  const { finding, active, scale } = props;
  return (
    <button
      className={`${styles.marker} ${styles[finding.severity]} ${
        active ? styles.active : ""
      }`}
      style={{
        left: `${finding.location!.x * 100}%`,
        top: `${finding.location!.y * 100}%`,
        // keep markers the same on-screen size while zooming
        transform: `translate(-50%, -50%) scale(${1 / scale})`,
      }}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      title={`${finding.tooth} — ${finding.title}`}
    >
      {finding.id}
    </button>
  );
}

export function ToothGlyph(props: { size?: number }) {
  const size = props.size ?? 40;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M11 6c-4 0-6 3.5-6 8 0 5 2.5 8 3.5 12.5C9.6 31.5 10.5 35 13 35c3 0 3-7.5 7-7.5s4 7.5 7 7.5c2.5 0 3.4-3.5 4.5-8.5C32.5 22 35 19 35 14c0-4.5-2-8-6-8-3.5 0-5 2-9 2s-5.5-2-9-2z" />
      <path d="M20 8v6" strokeDasharray="2 2" opacity=".6" />
    </svg>
  );
}
