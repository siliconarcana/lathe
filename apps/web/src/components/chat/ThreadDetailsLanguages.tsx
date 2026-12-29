import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { GitLanguagesInput } from "@lathe/contracts/git";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, CodeXmlIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { gitEnvironment } from "../../state/git";
import { useEnvironmentQueryData } from "../../state/query";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";

export function ThreadDetailsLanguages({
  environmentId,
  cwd,
  headSha,
}: GitLanguagesInput & { environmentId: EnvironmentId }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const languages = useEnvironmentQueryData(
    gitEnvironment.languages({ environmentId, input: { cwd, headSha } }),
  );
  const [collapsed, setCollapsed] = useLocalStorage(
    "lathe:thread-details:languages-collapsed",
    false,
    Schema.Boolean,
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  if (!languages?.length) return null;

  const total = languages.reduce((sum, language) => sum + language.bytes, 0);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const items = languages.map(({ name, bytes, color }) => {
    const share = bytes / total;
    const label = share < 0.001 ? `<${percent.format(0.001)}` : percent.format(share);
    return { name, bytes, color, label, size: formatBytes(bytes) };
  });
  const active = items.find((item) => item.name === (hovered ?? selected));
  const title = gt`Languages`;
  function interactions(name: string) {
    return {
      "aria-pressed": selected === name,
      onClick: () => setSelected(selected === name ? null : name),
      onMouseEnter: () => setHovered(name),
      onMouseLeave: () => setHovered(null),
      onFocus: () => setHovered(name),
      onBlur: () => setHovered(null),
    };
  }

  return (
    <ThreadDetailsSection headingId="thread-details-languages" title={title} showHeading={false}>
      <div
        className={collapsed ? "flex items-center gap-2 pe-2.5" : "group/languages @container"}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setSelected(null);
            setHovered(null);
          }
        }}
      >
        <div
          className={
            collapsed ? "min-w-0 flex-1" : "group-has-[[data-popup-open]]/languages:opacity-0"
          }
        >
          <ThreadDetailsControl
            aria-label={title}
            aria-expanded={!collapsed}
            onClick={() => {
              setSelected(null);
              setHovered(null);
              setCollapsed(!collapsed);
            }}
          >
            <CodeXmlIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 truncate">{title}</span>
            <span className="ms-auto truncate text-xs font-normal text-muted-foreground tabular-nums">
              {collapsed ? null : active ? `${active.name} · ${active.size}` : formatBytes(total)}
            </span>
            <ChevronDownIcon
              className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, !collapsed && "rotate-180")}
              aria-hidden
            />
          </ThreadDetailsControl>
        </div>
        <div
          className={cn(
            "flex overflow-hidden rounded-full",
            collapsed ? "h-1.5 w-1/3 shrink-0" : "mx-2.5 mt-1 mb-2 h-2",
          )}
        >
          {items.map(({ name, bytes, color, label, size }) => (
            <Tooltip key={name}>
              <TooltipTrigger
                delay={0}
                aria-label={`${name} ${label} ${size}`}
                {...interactions(name)}
                render={
                  <button
                    type="button"
                    className={cn(
                      "min-w-0 basis-0 cursor-pointer focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground",
                      active && active.name !== name && "opacity-35",
                    )}
                    style={{ flexGrow: bytes, backgroundColor: color }}
                  />
                }
              />
              <TooltipPopup role="tooltip" instantPosition>
                <span className="flex items-center gap-2 tabular-nums">
                  <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                  {name} <span className="text-muted-foreground">{label}</span> {size}
                </span>
              </TooltipPopup>
            </Tooltip>
          ))}
        </div>
        {!collapsed && (
          <div
            className={cn(
              "mx-1 grid max-h-32 gap-x-2 overflow-y-auto",
              items.some((item) => item.name.length > 7)
                ? "grid-cols-1 @xs:grid-cols-2"
                : "grid-cols-2",
            )}
          >
            {items.map(({ name, color, label }) => (
              <button
                type="button"
                key={name}
                {...interactions(name)}
                className={cn(
                  "flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs text-foreground/80 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active?.name === name && "bg-foreground/5",
                )}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="truncate">{name}</span>
                <span className="ms-auto text-muted-foreground tabular-nums">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </ThreadDetailsSection>
  );
}
