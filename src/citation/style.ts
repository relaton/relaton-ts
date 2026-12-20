// A citation style as an instance of the relaton-models CitationStyle
// model: scheme (name form, localized strings), citation/reference/name
// templates, per-type template variants selected on the ISO 690 clause 8
// kinds, the pack taxonomy, and named-rule selections. All rendering
// knowledge is data; the engine holds no styles. A pack may `extends` a
// base pack with a delta; the merge is deterministic and mirrors
// relaton-render's Iso690::Style#merge_delta. (Port of relaton-render's
// Iso690::Style.)

import { parse } from "yaml";
import { Template, field, type Field } from "./template.js";
import { kindFor, mappedKind } from "./kinds.js";
import { BUNDLED_STYLE_SOURCES } from "./styles.generated.js";

export interface NameForm {
  initials?: boolean;
  givenNameFirst?: boolean;
  rolePlacement?: string;
  completenameUpcase?: boolean;
  invertedAll?: boolean;
  listStyle?: string;
  orgUpcase?: boolean;
  creatorFallback?: string;
  loneEditorMarked?: boolean;
  initialsPeriod?: boolean;
  surnameUpcase?: boolean;
  initialsSeparator?: string;
  subsequentInitials?: boolean;
  subsequentSurnameUpcase?: boolean;
  etalCount?: number;
  etalDisplay?: number;
  inTextEtalCount?: number;
  inTextEtalDisplay?: number;
  editorsMarked?: boolean;
  cjkNameJoin?: string;
  cjkInitials?: boolean;
  [key: string]: unknown;
}

/** The NameFormRules model defaults (relaton-models NameFormRules), as
 * the Ruby engine reads them: a cited name upcases its surname and an
 * organization its name, editors are marked, initials keep their periods. */
const NAMEFORM_DEFAULTS: Record<string, unknown> = {
  initials: false,
  givenNameFirst: false,
  rolePlacement: "glue",
  completenameUpcase: false,
  invertedAll: false,
  listStyle: "",
  orgUpcase: true,
  creatorFallback: undefined,
  loneEditorMarked: false,
  initialsPeriod: true,
  surnameUpcase: true,
  initialsSeparator: " ",
  subsequentInitials: false,
  subsequentSurnameUpcase: true,
  etalCount: 0,
  etalDisplay: 0,
  inTextEtalCount: 0,
  inTextEtalDisplay: 1,
  editorsMarked: true,
  cjkNameJoin: "",
  cjkInitials: false,
};

/** Localized strings: named connectives plus arbitrary label overrides. */
export interface Locale {
  [key: string]: unknown;
  and?: string;
  others?: string;
  noDate?: string;
  noAuthor?: string;
  in?: string;
  at?: string;
  availableAt?: string;
  labels?: Record<string, string>;
  punct?: Record<string, string>;
}

export interface Scheme {
  system?: string;
  shortFromReference?: boolean;
  homeDocidType?: string[];
  defaultKind?: string;
  nameForm?: NameForm;
  locale?: Locale;
}

export interface TemplateMap {
  titleOpen?: string;
  titleClose?: string;
  citation: string;
  reference?: string;
  name?: string;
  series?: string;
  uri?: string;
  creators?: string;
  uriShort?: string;
  identifierMode?: string;
}

export interface TypeTemplate {
  type: string;
  home?: boolean;
  template?: string;
  short?: string;
  title?: string;
  noPlace?: boolean;
  fallbacks?: Record<string, string>;
  /** per-kind slot forms: the pattern the slot renders through
   * (", {{production}}"), the mirror of Ruby's TypeTemplate */
  series?: string;
  production?: string;
  authorizer?: string;
  /** the creator a kind takes when the record names none
   * (publisher_name | publisher_abbrev) */
  creatorFallback?: string;
  /** a kind every pack renders whether or not it declares it */
  inherit?: boolean;
}

export interface SortKey {
  attribute: string;
}

/** The named locale attributes' label keys, as in Ruby's LABEL_FOR. */
const LABEL_FOR: Record<keyof Omit<Locale, "labels" | "punct">, string> = {
  and: "and",
  others: "others",
  noDate: "no_date",
  noAuthor: "no_author",
  in: "in",
  at: "at",
  availableAt: "available_from",
};

export interface StyleInstance {
  name?: string;
  family?: string;
  extends?: string;
  requires?: string[];
  /** The citation-style language version the instance is written against
   * (docs/citation-style.md, the Versioning section); undefined on the
   * pre-versioning generation. */
  language_version?: string;
  scheme?: Scheme;
  templates: TemplateMap;
  perType?: TypeTemplate[];
  types?: Record<string, string>;
  rules?: Record<string, string>;
  sortKey?: SortKey[];
}

/** The citation-style language version this engine speaks; an instance
 * naming another one fails loudly at load, never mis-renders. */
export const LANGUAGE_VERSION = "1.0";

// The TemplateMap model defaults (relaton-models TemplateMap). `reference`
// has no default: an absent reference template means "no template".
const TEMPLATE_DEFAULTS: Record<string, unknown> = {
  titleOpen: "_",
  titleClose: "_",
  citation: "{{surname}}, {{date}}",
  name: "{{surname}}, {{givenNames}}",
  series: "",
  uri: "",
  creators: "",
  uriShort: "",
  identifierMode: "all",
};

export class Style {
  readonly name: string;
  readonly family: string;
  scheme: Scheme;
  templates: Partial<TemplateMap>;
  perType: TypeTemplate[];
  types: Record<string, string>;
  rules: Record<string, string>;
  sortKey: SortKey[];
  requires: string[];
  readonly languageVersion: string | undefined;
  private readonly instance: StyleInstance;

  constructor(instance: StyleInstance) {
    this.instance = instance;
    this.name = instance.name ?? "";
    this.family = instance.family ?? "";
    this.scheme = instance.scheme ?? {};
    this.templates = instance.templates ?? {};
    this.perType = instance.perType ?? [];
    this.types = instance.types ?? {};
    this.rules = instance.rules ?? {};
    this.sortKey = instance.sortKey ?? [];
    this.requires = instance.requires ?? [];
    this.languageVersion = instance.language_version || undefined;
  }

  get extends(): string | undefined {
    return this.instance.extends;
  }

  /** The ISO 690 kind of an item: the style's declared kind for the
   * type (mapped through the vocabulary where the declaration is a wire
   * type), then the vocabulary's mapping, then the declared default
   * kind, then the report fallback. */
  kindFor(type: string | undefined): string {
    const declared = this.types[type ?? ""];
    if (declared !== undefined && declared !== "") {
      return mappedKind(declared) ? kindFor(declared) : declared;
    }
    if (mappedKind(type)) return kindFor(type);
    const fallback = this.scheme.defaultKind ?? "";
    return fallback === "" ? kindFor(type) : fallback;
  }

  /** Per-type selection on the clause 8 kind; home variants split the
   * type when more than one entry carries the same type. */
  templateFor(kind: string, home?: boolean): string {
    return this.typeTemplateFor(kind, home)?.template ??
      this.templates.reference ?? "";
  }

  /** The home split applies to the short cite as it does to the
   * reference template. */
  shortTemplateFor(kind: string, home?: boolean): string | undefined {
    return this.typeTemplateFor(kind, home)?.short;
  }

  /** The absent-slot replacement text declared for a type, when any. */
  fallbackFor(kind: string, slot: string): string | undefined {
    return this.typeTemplateFor(kind)?.fallbacks?.[slot];
  }

  /** The kind's declared title form, when any entry of the kind
   * carries one (a home variant may shadow: the declaring entry wins) */
  titleFormFor(kind: string): string | undefined {
    const declared = this.perType.find(
      (t) => t.type === kind && (t.title ?? "") !== "",
    );
    return declared?.title;
  }

  typeTemplateFor(kind: string, home?: boolean): TypeTemplate | undefined {
    let candidates = this.perType.filter((t) => t.type === kind);
    // an external item never takes the home pattern: with home variants
    // present, a stated home selects the matching entry; an undefined
    // home falls back to the first entry of the kind
    if (candidates.length > 1 && home !== undefined) {
      candidates = candidates.filter((t) => (t.home ?? false) === home);
    }
    return candidates[0];
  }

  get titleOpen(): string {
    return this.templates.titleOpen ?? "_";
  }

  get titleClose(): string {
    return this.templates.titleClose ?? "_";
  }

  get nameForm(): NameForm {
    return { ...NAMEFORM_DEFAULTS, ...(this.scheme.nameForm ?? {}) } as NameForm;
  }

  /** The named attributes' label map alone: a delta's named attribute
   * (availableAt) outranks the base pack's labels hash carrying the
   * same label key. */
  namedLabelMap(): Record<string, string> {
    const locale = this.scheme.locale ?? {};
    const out: Record<string, string> = {};
    for (const [attr, label] of Object.entries(LABEL_FOR)) {
      const v = (locale as Record<string, unknown>)[attr];
      if (typeof v === "string" && v !== "") out[label] = v;
    }
    return out;
  }

  /** Named attributes merged under the labels hash. */
  labelMap(): Record<string, string> {
    return { ...this.namedLabelMap(), ...(this.scheme.locale?.labels ?? {}) };
  }

  /**
   * First-creator name form: the style's declared name template with
   * the surname upcased, per the name-and-date convention.
   */
  renderName(surname: string, given: string): string {
    const shown = this.nameForm.surnameUpcase ? surname.toUpperCase() : surname;
    const t = new Template(this.templates.name ?? "{{surname}}, {{givenNames}}");
    const fields: Record<string, Field> = {
      surname: field(shown !== "", shown),
      givennames: field(given !== "", given),
    };
    return t.evaluate(fields);
  }

  /**
   * The documented delta merge: perType entries merge per (type, home)
   * key (a delta re-declaring `article` never drops the base's
   * `monograph`); hash sections merge per key; a knob or template at
   * its model default counts as unset and inherits; scalars inherit
   * when unset; sortKey and requires union.
   */
  mergeDelta(base: Style): this {
    const merged = [...base.perType];
    for (const delta of this.perType) {
      const index = merged.findIndex((b) =>
        b.type === delta.type && (b.home ?? false) === (delta.home ?? false),
      );
      if (index >= 0) merged[index] = delta;
      else merged.push(delta);
    }
    (this.perType as TypeTemplate[]) = merged;
    (this.types as Record<string, string>) = { ...base.types, ...this.types };
    (this.rules as Record<string, string>) = { ...base.rules, ...this.rules };

    const scheme = this.scheme;
    const bs = base.scheme ?? {};
    scheme.system = scheme.system || bs.system;
    scheme.shortFromReference = scheme.shortFromReference ?? bs.shortFromReference;
    if (!scheme.homeDocidType?.length) scheme.homeDocidType = bs.homeDocidType;
    scheme.defaultKind = scheme.defaultKind || bs.defaultKind;

    // nameForm: a knob at the model default counts as unset: it inherits
    const baseNf: Record<string, unknown> = { ...NAMEFORM_DEFAULTS, ...(bs.nameForm ?? {}) };
    const nf: Record<string, unknown> = { ...NAMEFORM_DEFAULTS, ...(scheme.nameForm ?? {}) };
    for (const key of Object.keys(NAMEFORM_DEFAULTS)) {
      if (nf[key] === NAMEFORM_DEFAULTS[key] &&
        baseNf[key] !== NAMEFORM_DEFAULTS[key]) {
        nf[key] = baseNf[key];
      }
    }
    scheme.nameForm = nf as NameForm;

    // locale: named attributes inherit when unset; the labels hash wins
    // per key over the base's label map, and the delta's named
    // attributes assert over the inherited labels afterwards
    const locale = (scheme.locale = { ...(scheme.locale ?? {}) });
    const bl = bs.locale ?? {};
    for (const attr of Object.keys(LABEL_FOR)) {
      const v = (locale as Record<string, unknown>)[attr];
      if (v === undefined) {
        (locale as Record<string, unknown>)[attr] =
          (bl as Record<string, unknown>)[attr];
      }
    }
    const labels: Record<string, string> = { ...(locale.labels ?? {}) };
    // the base's label map is its named attributes merged under its
    // own labels hash, as in Ruby's Locale#label_map
    const baseMap = { ...baseNamedLabelMap(bl), ...(bl.labels ?? {}) };
    for (const [k, v] of Object.entries(baseMap)) {
      if (!(k in labels)) labels[k] = v;
    }
    for (const k of Object.keys(namedFrom(locale))) {
      delete labels[k];
    }
    locale.labels = labels;
    locale.punct = { ...(bl.punct ?? {}), ...(locale.punct ?? {}) };

    // templates: inherit when the delta's is at the model default
    const tpl = this.templates as Record<string, unknown>;
    const baseTpl = base.templates as Record<string, unknown>;
    const keys = new Set([...Object.keys(TEMPLATE_DEFAULTS), "reference"]);
    for (const key of keys) {
      const fresh = TEMPLATE_DEFAULTS[key];
      const val = tpl[key] ?? fresh;
      const baseVal = baseTpl[key];
      if (val === fresh && baseVal !== fresh && baseVal !== undefined) {
        tpl[key] = baseVal;
      }
    }

    this.sortKey =
      [...base.sortKey, ...this.sortKey].filter(
        (k, i, a) => a.findIndex((x) => x.attribute === k.attribute) === i,
      );
    this.requires =
      [...base.requires, ...this.requires].filter(
        (r, i, a) => a.indexOf(r) === i,
      );
    return this;
  }

  static load(nameOrPath: string, seen: string[] = []): Style {
    const source = readStyleSource(nameOrPath);
    const style = new Style(parse(source) as StyleInstance);
    if (style.languageVersion !== undefined && style.languageVersion !== LANGUAGE_VERSION) {
      throw new Error(
        `style ${JSON.stringify(style.name)} is written for citation-style ` +
          `language ${style.languageVersion}; this engine speaks ${LANGUAGE_VERSION}`,
      );
    }
    const bases = style.extends?.trim() ? style.extends.split(/\s+/).filter(Boolean) : [];
    for (const baseName of bases) {
      if (seen.includes(baseName)) {
        throw new Error(`circular extends ${baseName}`);
      }
      style.mergeDelta(Style.load(baseName, [...seen, baseName]));
    }
    return style;
  }
}

function baseNamedLabelMap(locale: Locale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [attr, label] of Object.entries(LABEL_FOR)) {
    const v = (locale as Record<string, unknown>)[attr];
    if (typeof v === "string" && v !== "") out[label] = v;
  }
  return out;
}

/** The label keys the locale's own named attributes declare. */
function namedFrom(locale: Locale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [attr, label] of Object.entries(LABEL_FOR)) {
    const v = (locale as Record<string, unknown>)[attr];
    if (typeof v === "string") out[label] = v;
  }
  return out;
}

// Node-only file loading is injected (setStyleFileLoader): the runtime reads
// the bundled packs from styles.generated.js and never touches node:fs, so
// Worker bundles carry no node builtins.
let styleFileLoader: ((path: string) => string) | null = null;

/** Registers a file loader for pack paths (Node callers; readFileSync). */
export function setStyleFileLoader(loader: (path: string) => string): void {
  styleFileLoader = loader;
}

function readStyleSource(nameOrPath: string): string {
  if (nameOrPath.includes("/") && nameOrPath.endsWith(".yml")) {
    if (!styleFileLoader) {
      throw new Error(
        `loading a style pack from a file path needs setStyleFileLoader ` +
          `(Node); bundled packs load by name`,
      );
    }
    return styleFileLoader(nameOrPath);
  }
  const bundled = BUNDLED_STYLE_SOURCES[nameOrPath];
  if (bundled !== undefined) return bundled;
  throw new Error(`unknown style ${nameOrPath}`);
}
