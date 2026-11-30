/**
 * The Copilot input's research-skill entry (sci-skills-alignment ticket 11, prototype decision 9: a button beside the input
 * that opens a menu in two groups, "only you start" and "the Copilot may also call"). A skill that cannot start stays in the
 * list, grey, and says why; choosing one that can puts it in the input as a chip (the panel then starts a new conversation
 * with it on Send). Keyboard: the button opens it, the arrow keys, Home and End move between everything in it (the entries and
 * the "open settings" button when the permission is off), Enter chooses, Escape or Tab closes it and gives the focus back to
 * the button. The button is text only (DESIGN.md: a text button takes no icon; the prototype's icon-only star has no
 * Dazzle artwork, and a lucide exception is the user's to give: reported on the ticket).
 */
import type { ResearchSkillEntry, ResearchSkillListing, SkillUnavailableReason } from "@argelanderspace/contracts";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../lib/icons";
import { ActionButton, Button } from "../ui";

export const SKILL_REASON_KEYS = {
  file_tools_off: "copilot.skill.reason.file_tools_off",
  no_copy: "copilot.skill.reason.no_copy",
  altered: "copilot.skill.reason.altered",
  unreadable: "copilot.skill.reason.unreadable",
  ads_pending: "copilot.skill.reason.ads_pending",
} as const satisfies Record<SkillUnavailableReason, string>;

const DESC_KEYS = {
  "find-papers": "copilot.skill.desc.find-papers",
  "read-a-paper": "copilot.skill.desc.read-a-paper",
  "build-argument-library": "copilot.skill.desc.build-argument-library",
  "calibrate-to-library": "copilot.skill.desc.calibrate-to-library",
  "research-proposal": "copilot.skill.desc.research-proposal",
  "implement-proposal": "copilot.skill.desc.implement-proposal",
  "build-paper-argument": "copilot.skill.desc.build-paper-argument",
  "write-paper": "copilot.skill.desc.write-paper",
} as const;

/** The one-line description in the interface's language; a skill without an own line shows upstream's. */
export const skillLine = (t: TFunction, skill: ResearchSkillEntry): string =>
  skill.name in DESC_KEYS ? t(DESC_KEYS[skill.name as keyof typeof DESC_KEYS]) : skill.description;

export function SkillMenu({ listing, failed, failedWhy, disabled, onOpen, onChoose, onOpenFileToolsSettings }: {
  listing: ResearchSkillListing | null;
  /** The list could not be read. */
  failed: boolean;
  /** With `failed`: the error code the host or the network gave. */
  failedWhy?: string | undefined;
  disabled: boolean;
  /** Asked each time the menu opens, so the list (and the file permission) is read afresh. */
  onOpen: () => void;
  onChoose: (skill: string) => void;
  onOpenFileToolsSettings?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // the entries, and the "open settings" button of the permission note: all of them are reached with the arrow keys
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [data-menu-action]') ?? [])];
  useEffect(() => {
    if (!open) return;
    const all = items();
    // the first entry that can be chosen; with none (the permission is off) the first thing that can be done, the settings button, else the first reason
    (all.find((item) => item.getAttribute("aria-disabled") !== "true") ?? all[0])?.focus();
    const close = (event: MouseEvent) => { if (!list.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open, listing]);
  const shut = (focus = true) => { setOpen(false); if (focus) trigger.current?.focus(); };
  const onKey = (event: React.KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (next: number) => { event.preventDefault(); all[(next + all.length) % all.length]?.focus(); };
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); shut(); }
    else if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at <= 0 ? all.length - 1 : at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(all.length - 1);
    else if (event.key === "Tab") { event.preventDefault(); shut(); }
    // Enter (and Space) on an entry chooses it, as the button's own key would; done here so it is one rule for every browser
    else if ((event.key === "Enter" || event.key === " ") && at >= 0) { event.preventDefault(); all[at]?.click(); }
  };
  const groups: { key: "userOnly" | "both"; skills: ResearchSkillEntry[] }[] = [
    { key: "userOnly", skills: listing?.skills.filter((skill) => skill.userOnly) ?? [] },
    { key: "both", skills: listing?.skills.filter((skill) => !skill.userOnly) ?? [] },
  ];
  const choose = (skill: ResearchSkillEntry) => { if (skill.unavailable) return; shut(); onChoose(skill.name); };
  return <div className="copilot-skill-wrap">
    <ActionButton ref={trigger} unstyled mode="text" label={t("copilot.skill.menu")} tooltip={t("copilot.skill.menuTooltip")} data-ui="copilot-skill-menu-button" className="btn ghost copilot-skill-button" aria-haspopup="menu" aria-expanded={open} disabled={disabled}
      onClick={() => { if (!open) onOpen(); setOpen(!open); }}>
      {t("copilot.skill.menuShort")}
    </ActionButton>
    {open && <div ref={list} className="pane-tool-menu copilot-skill-menu" role="menu" aria-label={t("copilot.skill.menu")} data-ui="copilot-skill-menu" onKeyDown={onKey}>
      {failed && <p className="copilot-skill-note" role="alert" data-ui="copilot-skill-menu-failed">{failedWhy ? t("copilot.skill.listFailedWhy", { why: failedWhy }) : t("copilot.skill.listFailed")}</p>}
      {listing?.fileTools === "off" && <div className="copilot-skill-note" role="status" data-ui="copilot-skill-file-tools-off">
        <span>{t("copilot.skill.fileToolsOff")}</span>
        {onOpenFileToolsSettings && <Button data-ui="copilot-skill-open-settings" data-menu-action="" onClick={() => { shut(false); onOpenFileToolsSettings(); }}>{t("copilot.intake.openFileToolsSettings")}</Button>}
      </div>}
      {!listing && !failed && <p className="copilot-skill-note" role="status">{t("copilot.skill.loading")}</p>}
      {groups.map((group) => group.skills.length > 0 && <div key={group.key} role="group" aria-label={t(group.key === "userOnly" ? "copilot.skill.group.userOnly" : "copilot.skill.group.both")} data-ui="copilot-skill-group" data-ui-key={group.key}>
        <div className="copilot-skill-group-title" aria-hidden="true">{t(group.key === "userOnly" ? "copilot.skill.group.userOnly" : "copilot.skill.group.both")}</div>
        {group.skills.map((skill) => <button key={skill.name} type="button" role="menuitem" className="pane-tool-opt copilot-skill-item" aria-disabled={skill.unavailable ? true : undefined} data-ui="copilot-skill-option" data-ui-key={skill.name} data-unavailable={skill.unavailable} onClick={() => choose(skill)}>
          <span className="copilot-skill-name"><code>{skill.name}</code>{skill.userOnly && <span className="copilot-skill-user" title={t("copilot.skill.userOnlyMark")}><Icon name="user" cls="ico-sm" /><span className="sr-only">{t("copilot.skill.userOnlyMark")}</span></span>}</span>
          <small>{skillLine(t, skill)}</small>
          {skill.unavailable && <small className="copilot-skill-reason" data-ui="copilot-skill-reason">{t(SKILL_REASON_KEYS[skill.unavailable])}{skill.cause ? ` (${skill.cause})` : ""}</small>}
        </button>)}
      </div>)}
      <p className="copilot-skill-foot">{t("copilot.skill.foot")}</p>
    </div>}
  </div>;
}
