import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../lib/icons";
import { Button } from "../ui";

/** A block of prepared text with a copy action; a refused clipboard is said as such, never as copied. */
export function PreparedText({ label, text, uiKey, fields }: { label: string; text: string; uiKey: string; fields?: boolean }) {
  if (fields) return <PreparedFields label={label} text={text} uiKey={uiKey} />;
  return <PreparedBlock label={label} text={text} uiKey={uiKey} />;
}

/** "Label: value" lines, each with its own copy: the value alone goes to the clipboard, for the field it belongs in. */
function PreparedFields({ label, text, uiKey }: { label: string; text: string; uiKey: string }) {
  const rows = text.split("\n").map((line) => {
    const at = line.search(/[:：]/);
    return at < 0 ? { name: "", value: line.trim() } : { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
  });
  return (
    <div className="tut-prepared tut-prepared-fields" data-ui="tutorial-prepared-text" data-ui-key={uiKey}>
      <div className="tut-prepared-head">
        <span>{label}</span>
      </div>
      {rows.map((row, i) => (
        <PreparedRow key={i} name={row.name} value={row.value} uiKey={`${uiKey}.${i}`} />
      ))}
    </div>
  );
}

function PreparedRow({ name, value, uiKey }: { name: string; value: string; uiKey: string }) {
  const { t } = useTranslation();
  const { state, copy } = useCopy(value);
  return (
    <div className="tut-prepared-row">
      <div className="tut-prepared-row-head">
        <span className="tut-prepared-name">{name}</span>
        <Button unstyled className={"btn ghost" + (state === "copied" ? " ok" : "")} data-ui="copy-tutorial-text" data-ui-key={uiKey} onClick={() => void copy()}>
          <Icon name={state === "copied" ? "check" : "copy"} cls="ico-sm" />
          {state === "copied" ? t("tutorial.ui.copied") : t("tutorial.ui.copy")}
        </Button>
      </div>
      <div className="tut-prepared-value">{value}</div>
      {state === "failed" && (
        <div className="tut-prepared-error" role="alert" data-ui="tutorial-copy-failed">
          {t("tutorial.ui.copyFailed")}
        </div>
      )}
    </div>
  );
}

function useCopy(text: string) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setState("copied");
      timer.current = window.setTimeout(() => setState("idle"), 1600);
    } catch {
      setState("failed");
    }
  };
  return { state, copy };
}

function PreparedBlock({ label, text, uiKey }: { label: string; text: string; uiKey: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setState("copied");
      timer.current = window.setTimeout(() => setState("idle"), 1600);
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="tut-prepared" data-ui="tutorial-prepared-text" data-ui-key={uiKey}>
      <div className="tut-prepared-head">
        <span>{label}</span>
        <Button unstyled className={"btn ghost" + (state === "copied" ? " ok" : "")} data-ui="copy-tutorial-text" data-ui-key={uiKey} onClick={() => void copy()}>
          <Icon name={state === "copied" ? "check" : "copy"} cls="ico-sm" />
          {state === "copied" ? t("tutorial.ui.copied") : t("tutorial.ui.copy")}
        </Button>
      </div>
      <pre>{text}</pre>
      {state === "failed" && (
        <div className="tut-prepared-error" role="alert" data-ui="tutorial-copy-failed">
          {t("tutorial.ui.copyFailed")}
        </div>
      )}
    </div>
  );
}
