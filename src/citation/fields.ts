// Field resolver: builds the template evaluator's field table from a
// relaton item — the ISO 690 clause 7 data elements (ELEMENT_SLOTS), the
// creator-date group, the role slot, the name-form fields of the principal
// creator (surname, givenNames), and the disambiguator supplied by the
// caller. (Port of relaton-render's Iso690::Fields.)

import { field, Template, type Field } from "./template.js";
import { resolveRules, type SlotRenderer } from "./rules.js";
import {
  asArray,
  buildElement,
  contentOf,
  Creator,
  ELEMENT_SLOTS,
  setRelationFieldsHook,
  type Element,
  type ElOpts,
} from "./elements.js";
import type { Style } from "./style.js";
import type { I18n } from "./i18n.js";

export { asArray, contentOf };

export interface Rec {
  type?: string;
  docidentifier?: {
    content?: unknown;
    type?: string;
    primary?: boolean;
    scope?: string;
  }[];
  title?: { content?: unknown; type?: string | null; language?: string | string[] }[];
  date?: {
    type?: string;
    at?: unknown;
    from?: unknown;
    to?: unknown;
    on?: unknown;
  }[];
  contributor?: Record<string, any>[];
  edition?: unknown;
  series?: { title?: unknown; number?: unknown; run?: unknown }[];
  medium?: unknown;
  place?: { city?: unknown; region?: unknown; country?: unknown; formatted_place?: unknown; formattedPlace?: unknown }[];
  accesslocation?: unknown;
  docnumber?: unknown;
  relation?: { type?: string; description?: unknown; bibitem?: Rec }[];
  extent?: {
    locality?: Record<string, any>[];
    locality_stack?: { locality?: Record<string, any>[] }[];
  }[];
  size?: unknown;
  status?: { stage?: { content?: unknown }; iteration?: unknown };
  copyright?: Record<string, any>[];
  license?: unknown[];
  source?: Record<string, any>[];
  [key: string]: unknown;
}

export class Ctx {
  constructor(
    readonly rec: Rec,
    readonly style: Style,
    readonly i18n: I18n,
  ) {}

  hasRole(c: Record<string, any>, role: string): boolean {
    const roles = asArray(c?.role).map((r: any) =>
      typeof r === "string" ? r : r?.type ?? ""
    );
    return roles.includes(role);
  }

  contributors(role: string): Record<string, any>[] {
    return asArray(this.rec.contributor).filter((c) =>
      this.hasRole(c, role)
    );
  }
}

/**
 * The declared absent-slot fallback for a kind: a per-type `fallbacks` map
 * entry, looked up by the slot name.
 */
function fallbackFor(
  style: Style,
  kind: string,
  slot: string,
): string | undefined {
  const tt = style.typeTemplateFor(kind);
  const map = tt?.fallbacks;
  if (!map) return undefined;
  return map[slot] ?? map[slot.replace(/_/g, "")];
}

function slotKey(slot: string): string {
  return slot.replace(/_/g, "").toLowerCase();
}

export function buildFields(
  ctx: Ctx,
  disambiguator: string,
  overrides: Partial<Record<string, SlotRenderer>> = {},
  short = false,
  kindOverride?: string,
): Record<string, Field> {
  const { style, i18n, rec } = ctx;
  const kind = kindOverride ?? style.kindFor(rec.type);
  const elOpts = (extra: Partial<ElOpts> = {}): ElOpts => ({
    style,
    i18n,
    short,
    kind,
    ...extra,
  });

  const buildField = (slot: string): Field => {
    const element: Element | null = buildElement(slot, rec, elOpts());
    if (!element) return field(false, "");
    const text = element.render();
    if (element.present() && text !== "") return field(true, text);
    return field(false, "");
  };

  const elementField = (slot: string): Field => {
    const built = buildField(slot);
    if (built.present) return built;
    const fallback = fallbackFor(style, kind, slot);
    if (fallback !== undefined && fallback !== "") return field(true, fallback);
    return field(false, "");
  };

  const rawField = (slot: string): Field => {
    const built = buildField(slot);
    return built.present ? built : field(false, "");
  };

  const table: Record<string, Field> = {};
  for (const slot of ELEMENT_SLOTS) {
    table[slotKey(slot)] = elementField(slot);
  }

  // role slot: the editors' role marker ("(eds.)", "（編）") as a template
  // slot: a creator list that is not all editors cites no role
  const creator = new Creator(rec, elOpts());
  table["role"] = creator.present() && creator.roleMarker() !== ""
    ? field(true, creator.roleMarker())
    : field(false, "");

  // dategroup: the date with the updated date nested ("(2018 (updated
  // November 2018))"); the bare date slot stays untouched
  {
    const date = rawField("date");
    const updatedEl = buildElement("updated", rec, elOpts());
    const nestedFn = updatedEl &&
        typeof (updatedEl as unknown as { nested?: () => string }).nested ===
          "function"
      ? (updatedEl as unknown as { nested: () => string }).nested
      : null;
    const nested = updatedEl && updatedEl.present() && nestedFn
      ? nestedFn.call(updatedEl)
      : "";
    if (date.present || nested !== "") {
      const inner = date.present ? `${date.text}${nested}` : nested.trim();
      table["dategroup"] = field(true, `(${inner})`);
    } else {
      const fallback = fallbackFor(style, kind, "dategroup");
      table["dategroup"] = fallback !== undefined && fallback !== ""
        ? field(true, fallback)
        : field(false, "");
    }
  }

  // disambiguateddate: the date carrying the batch disambiguation suffix
  // ("2022a"): identity when the caller passes none
  const dateField = table["date"]!;
  table["disambiguateddate"] = disambiguator === "" || !dateField.present
    ? dateField
    : field(true, `${dateField.text}${disambiguator}`);

  // name fields of the principal creator
  table["surname"] = field(creator.present(), creator.inText());
  const principalGiven = creator.principalGiven();
  table["givennames"] = field(principalGiven !== "", principalGiven);
  table["disambiguator"] = field(disambiguator !== "", disambiguator);

  // the pack's named-rule selections override the default slot builders
  for (const [slot, fn] of Object.entries(overrides)) {
    if (!fn) continue;
    const result = fn(ctx as never);
    if (result !== undefined) table[slotKey(slot)] = result;
  }

  return table;
}

// The Relation element renders a host reference through the field table:
// the builder is registered here so elements.ts needs no import back.
setRelationFieldsHook((rec, style, i18n) => {
  const ctx = new Ctx(rec, style, i18n);
  return buildFields(ctx, "", resolveRules(style.rules));
});

export interface RenderOptions {
  style?: string;
  lang?: string;
  disambiguator?: string;
}

export function renderReference(
  rec: Rec,
  style: Style,
  i18n: I18n,
): string {
  const fields = buildFields(
    new Ctx(rec, style, i18n),
    "",
    resolveRules(style.rules),
  );
  const kind = style.kindFor(rec.type);
  const home = homeDocid(rec, style);
  const template = style.templateFor(kind, home);
  const out = new Template(template, i18n.punctuation()).evaluate(fields);
  if (out.trim() === "") {
    throw new Error("no renderable elements");
  }
  return out;
}

export function renderCitation(
  rec: Rec,
  style: Style,
  i18n: I18n,
  disambiguator = "",
): string {
  const fields = buildFields(
    new Ctx(rec, style, i18n),
    disambiguator,
    resolveRules(style.rules),
  );
  return new Template(style.templates.citation ?? "", i18n.punctuation())
    .evaluate(fields);
}

/** A home designation (the scheme's homeDocidType list) marks the item
 * for its home pattern; without a declared list no item is home. */
export function homeDocid(rec: Rec, style: Style): boolean {
  const types = style.scheme.homeDocidType ?? [];
  return asArray(rec.docidentifier).some((d) =>
    types.includes(d.type ?? "")
  );
}

export { Template, field };
export type { Field };
