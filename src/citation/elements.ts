// The ISO 690 clause 7 data elements: each wraps typed data taken from
// the relaton item; `present()` is the omission predicate, `render()` the
// element's formatting. Punctuation between elements belongs to the
// kind/style, not the element. (Port of relaton-render's Iso690::Element
// and Iso690::Elements.)

import { Template, field, type Field } from "./template.js";
import type { Punctuation } from "./punctuation.js";
import type { Style } from "./style.js";
import type { I18n } from "./i18n.js";
import type { Rec } from "./fields.js";

export interface ElOpts {
  style: Style;
  i18n: I18n;
  short?: boolean;
  kind?: string;
}

export function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

export function contentOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(contentOf).find(Boolean) ?? "";
  if (typeof v === "object" && v !== null) {
    const c = (v as Record<string, unknown>).content;
    if (c !== undefined) return contentOf(c);
  }
  return "";
}

function localized(v: unknown): string {
  return contentOf(v);
}

const COMPONENT_KINDS = ["component_part", "serial_part", "webdoc"];

export class Element {
  protected readonly model: Rec;
  protected readonly style: Style;
  protected readonly i18n: I18n;
  protected readonly shortMode: boolean;
  protected readonly kind: string | undefined;

  constructor(model: Rec, opts: ElOpts) {
    this.model = model;
    this.style = opts.style;
    this.i18n = opts.i18n;
    this.shortMode = opts.short === true;
    this.kind = opts.kind;
  }

  present(): boolean {
    return false;
  }

  render(): string {
    return "";
  }

  // ---- shared reading of the model ------------------------------------

  protected localized(v: unknown): string {
    return localized(v);
  }

  // Localizable values scoped to the render language: the variants
  // declared in that language, or all of them when none matches.
  protected titlesInLang<T extends { language?: unknown }>(values: T[]): T[] {
    const inLang = values.filter((t) => {
      const langs = asArray(t.language).map((l) => String(l));
      return langs.includes(this.i18n.lang);
    });
    return inLang.length === 0 ? values : inLang;
  }

  protected contributors(
    role: string,
    model: Rec = this.model,
  ): Record<string, any>[] {
    return asArray(model.contributor as Record<string, any>[]).filter((c) =>
      this.hasRole(c, role)
    );
  }

  protected hasRole(contributor: Record<string, any>, role: string): boolean {
    return asArray(contributor.role).some((r: any) =>
      typeof r === "string" ? r === role : r?.type === role
    );
  }

  protected get nameForm(): Record<string, any> {
    return this.style.nameForm as Record<string, any>;
  }

  protected orgName(contributor: Record<string, any>): string {
    const org = contributor.organization ?? {};
    const upcase = this.nameForm.orgUpcase !== false;
    const name = asArray(org.name)
      .map((n: unknown) => {
        const text = localized(n);
        return upcase ? text.toUpperCase() : text;
      })
      .join(this.listSeparator);
    const abbrev = localized(org.abbreviation);
    return name === "" || abbrev === "" ? name : `${name} (${abbrev})`;
  }

  protected itemKind(): string {
    return this.kind ?? this.style.kindFor(this.model.type);
  }

  protected get punctuation(): Punctuation {
    return this.i18n.punctuation();
  }

  protected personCompletename(person: Record<string, any> | undefined): string {
    return localized(person?.name?.completename);
  }

  protected personSurname(person: Record<string, any> | undefined): string {
    return localized(person?.name?.surname);
  }

  protected personGiven(person: Record<string, any>): string {
    const parts = asArray(person.name?.forename).map((f: unknown) => {
      const content = localized(f);
      if (content !== "") return content;
      const initial = (f as Record<string, unknown> | undefined)?.initial;
      if (initial !== undefined && String(initial) !== "") {
        return this.reinitials(String(initial));
      }
      return "";
    }).filter((s: string) => s !== "");
    const sep = String(this.nameForm.initialsSeparator ?? " ");
    let names = parts;
    if (names.length === 0) {
      // the wire shape also carries the given name as a scalar `given`
      const given = contentOf(person.name?.given);
      if (given !== "") names = given.split(/\s+/).filter(Boolean);
    }
    if (names.length === 0) {
      return this.reinitials(localized(person.name?.formatted_initials));
    }
    if (this.initials()) return this.givenWithFirstFull(names, sep);
    return names.join(" ");
  }

  // The document-history name form: the first forename cites in full,
  // the rest as initials.
  private givenWithFirstFull(parts: string[], sep: string): string {
    const initials = parts.map((p) => this.initial(p));
    if (this.nameForm.subsequentInitials !== true) return initials.join(sep);
    const rest = parts.slice(1).map((p) => this.initial(p)).join(sep);
    return rest === "" ? parts[0]! : `${parts[0]}${sep}${rest}`;
  }

  // Declared initials are a list in string form; tokenize and rejoin per
  // the style's initialsPeriod and initialsSeparator.
  private reinitials(raw: string): string {
    const sep = String(this.nameForm.initialsSeparator ?? " ");
    const dots = this.nameForm.initialsPeriod !== false;
    return raw.trim().split(/(?<=\.)(?!-)\s*|\s+/).filter((tok) => tok !== "")
      .map((tok) => dots
        ? tok.endsWith(".") ? tok : `${tok}.`
        : tok.replace(/\./g, ""))
      .join(sep);
  }

  private initial(name: string): string {
    const first = name.slice(0, 1);
    return this.nameForm.initialsPeriod !== false ? `${first}.` : first;
  }

  private initials(): boolean {
    return this.nameForm.initials === true;
  }

  protected joinNames(names: string[]): string {
    const sep = this.listSeparator;
    const and = this.i18n.label("and");
    if (and === "" && names.length > 1) return names.join(sep);
    const oxford = this.i18n.label("oxford_comma");
    if (this.serialList() && names.length > 1 && oxford !== "") {
      return `${names.slice(0, -1).join(sep)}${oxford} ${and} ${names[names.length - 1]}`;
    }
    if (names.length === 0) return "";
    if (names.length === 1) return names[0]!;
    if (names.length === 2) return names.join(` ${and} `);
    return `${names.slice(0, -1).join(sep)}${oxford} ${and} ${names[names.length - 1]}`;
  }

  protected get listSeparator(): string {
    return this.punctuation.serialSeparator;
  }

  protected serialList(): boolean {
    return this.nameForm.listStyle === "serial";
  }

  protected itemKindIs(...kinds: string[]): boolean {
    return kinds.includes(this.itemKind());
  }
}

// ---- Creator -----------------------------------------------------------

const PRINCIPAL_ROLES = [
  "author", "editor", "composer", "photographer", "artist", "illustrator",
  "performer",
];

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

export class Creator extends Element {
  present(): boolean {
    return this.creatorsList().length > 0 || this.fallbackName() !== "";
  }

  render(): string {
    if (this.shortMode) return this.plainRender();
    const joined = this.namesText();
    if (this.rolePlacement() === "afterPeriod") {
      if (this.editors() && this.marked()) {
        return `${this.period(joined)}${this.roleSpace()}${this.roleParenthesis()} `;
      }
      return `${this.period(joined)} `;
    }
    const marker = this.editors() && this.marked()
      ? `${this.roleSpace()}${this.roleParenthesis()}`
      : "";
    return `${joined}${marker}`;
  }

  /** The name list as the style declares it: no role marker, no wrap. */
  namesText(): string {
    const truncated = this.truncatedCreators();
    if (truncated !== null) return truncated;
    if (this.creatorsList().length === 0) return this.fallbackName();
    const form = this.style.templates.creators;
    if (form && form !== "") {
      return new Template(form, this.punctuation).evaluate({
        names: field(true, this.joinNames(this.names())),
      });
    }
    return this.joinNames(this.names());
  }

  /** The short cite splits after the creators: a plain join, no wrap. */
  plainRender(): string {
    const marker = this.editors() && this.marked()
      ? `${this.roleSpace()}${this.roleParenthesis()}`
      : "";
    return `${this.joinNames(this.names())}${marker}`;
  }

  roleParenthesis(): string {
    const open = this.i18n.punctFetch("open-paren", "(");
    const close = this.i18n.punctFetch("close-paren", ")");
    return `${open}${this.roleWord()}${close}`;
  }

  roleSpace(): string {
    return this.i18n.punctFetch("marker-space", " ");
  }

  /** The template-level role slot ("{{role}}"). */
  roleMarker(): string {
    return this.editors() ? `${this.roleSpace()}${this.roleParenthesis()}` : "";
  }

  rolePlacement(): string {
    return String(this.nameForm.rolePlacement ?? "glue");
  }

  period(text: string): string {
    return text.endsWith(".") ? text : `${text}.`;
  }

  marked(): boolean {
    return this.nameForm.editorsMarked !== false &&
      (this.creatorsList().length > 1 || this.nameForm.loneEditorMarked === true);
  }

  roleWord(): string {
    return this.i18n.label(this.creatorsList().length === 1 ? "ed" : "eds");
  }

  /** In-text (name-and-date) form: the principal creator only; at the
   * style's et-al threshold the cite truncates. */
  inText(): string {
    if (this.inTextEtal()) return this.inTextEtalRender();
    const first = this.creatorsList()[0];
    const name = first ? this.inTextName(first) : "";
    return this.etal() ? `${name}${this.etalSuffix()}` : name;
  }

  private inTextEtalRender(): string {
    const names = this.creatorsList()
      .slice(0, Number(this.nameForm.inTextEtalDisplay ?? 1))
      .map((c) => this.inTextName(c));
    return `${this.joinNames(names)}${this.etalSuffix()}`;
  }

  etalSuffix(): string {
    const label = this.i18n.label("others");
    if (this.nameForm.listStyle === "serial") {
      return `${this.punctuation.serialSeparator}${label}`;
    }
    const spaceEmpty = this.punctuation.separatorSpace === "";
    const gap = spaceEmpty && CJK_RE.test(label) ? "" : " ";
    return `${gap}${label}`;
  }

  private inTextName(contributor: Record<string, any>): string {
    const person = contributor.person;
    if (!person) return this.orgName(contributor);
    const complete = this.completename(person);
    if (complete !== null) return complete;
    const raw = String(this.personSurname(person) ?? "");
    return this.nameForm.surnameUpcase !== false ? raw.toUpperCase() : raw;
  }

  private inTextEtal(): boolean {
    const count = Number(this.nameForm.inTextEtalCount ?? 0);
    return count > 0 && this.creatorsList().length >= count;
  }

  private etal(): boolean {
    const count = Number(this.nameForm.etalCount ?? 0);
    return count > 0 && this.creatorsList().length >= count;
  }

  publicIdentities(person: Record<string, any>): string {
    if (this.shortMode) return "";
    return asArray(person.identifier).map((id: Record<string, any>) => {
      const content = contentOf(id?.content);
      if (content.trim() === "") return "";
      return typeof id?.type === "string" && id.type !== ""
        ? `[${id.type} ${content}]`
        : `[${content}]`;
    }).filter((s: string) => s !== "").join(" ");
  }

  subsequentName(contributor: Record<string, any>): string {
    return this.format(contributor, false);
  }

  principalGiven(): string {
    const principal = this.creatorsList()[0];
    if (!principal) return "";
    const person = principal.person;
    if (!person) return "";
    if (this.completename(person) !== null) return "";
    return this.personGiven(person);
  }

  protected creatorsList(): Record<string, any>[] {
    for (const role of PRINCIPAL_ROLES) {
      const found = this.contributors(role);
      if (found.length > 0) return found;
    }
    return [];
  }

  protected fallbackName(): string {
    const orgs = this.contributors("publisher");
    let name: string[] = [];
    const declared = this.declaredCreatorFallback();
    if (declared === "publisher_abbrev") {
      name = orgs.map((c) => localized(c.organization?.abbreviation));
    } else if (declared === "publisher_name") {
      name = orgs.map((c) => this.orgName(c));
    }
    return this.joinNames(name.filter((n) => n !== ""));
  }

  private declaredCreatorFallback(): string | undefined {
    const tt = this.style.typeTemplateFor(this.itemKind());
    const own = tt?.creatorFallback;
    if (own !== undefined && own !== "") return own;
    return this.nameForm.creatorFallback as string | undefined;
  }

  private names(): string[] {
    return this.creatorsList().map((c, i) => this.format(c, i === 0));
  }

  private truncatedCreators(): string | null {
    const count = Number(this.nameForm.etalCount ?? 0);
    const display = Number(this.nameForm.etalDisplay ?? 0);
    if (count <= 0 || display <= 0 || this.creatorsList().length < count) {
      return null;
    }
    const names = this.creatorsList().slice(0, display).map((c, i) =>
      this.format(c, i === 0)
    );
    return names.join(this.punctuation.serialSeparator) + this.etalSuffix();
  }

  private format(contributor: Record<string, any>, first: boolean): string {
    const person = contributor.person;
    if (!person) return this.orgName(contributor);
    const name = this.completenameName(person, first) ||
      this.personalName(person, first);
    const withIds = [name, this.publicIdentities(person)].filter((s) => s !== "")
      .join(" ");
    return withIds === "" ? this.orgName(contributor) : withIds;
  }

  private completenameName(
    person: Record<string, any>,
    first: boolean,
  ): string | null {
    const complete = this.completename(person);
    if (complete === null) return null;
    if (this.nameForm.completenameUpcase !== true) return complete;
    return first ? this.style.renderName(complete, "") : complete.toUpperCase();
  }

  private personalName(person: Record<string, any>, first: boolean): string {
    const surname = String(this.personSurname(person) ?? "");
    const given = this.personGiven(person);
    if (this.cjkName(surname, given) && this.nameForm.cjkInitials !== true) {
      const join = String(this.nameForm.cjkNameJoin ?? "");
      const inverted = (first || this.nameForm.invertedAll === true) &&
        this.nameForm.givenNameFirst !== true;
      const shown = inverted || first
        ? (this.nameForm.surnameUpcase !== false ? surname.toUpperCase() : surname)
        : (this.nameForm.subsequentSurnameUpcase !== false
          ? surname.toUpperCase()
          : surname);
      return `${shown}${join}${this.cjkGiven(person)}`;
    }
    const inverted = (first || this.nameForm.invertedAll === true) &&
      this.nameForm.givenNameFirst !== true;
    if (inverted) return this.style.renderName(surname, given);
    const shown = this.nameForm.subsequentSurnameUpcase !== false
      ? surname.toUpperCase()
      : surname;
    return [this.personGiven(person), shown].filter((s) => s !== "").join(" ");
  }

  private cjkName(...parts: string[]): boolean {
    return parts.some((p) => CJK_RE.test(String(p ?? "")));
  }

  private cjkGiven(person: Record<string, any>): string {
    return asArray(person.name?.forename).map((f: unknown) => {
      const content = localized(f);
      if (content !== "") return content;
      const initial = (f as Record<string, unknown> | undefined)?.initial;
      return initial === undefined ? "" : String(initial);
    }).filter((s: string) => s !== "").join("");
  }

  private editors(): boolean {
    const list = this.creatorsList();
    return list.length > 0 && list.every((c) => this.hasRole(c, "editor"));
  }

  private completename(person: Record<string, any>): string | null {
    const value = this.personCompletename(person);
    return value === "" ? null : value;
  }
}

// ---- Title -------------------------------------------------------------

export class TitleElement extends Element {
  present(): boolean {
    return this.citedTitle() !== "";
  }

  /** The citation capsule's plain title: the resource's own title, no
   * designation. */
  plain(): string {
    return this.mainTitle();
  }

  render(): string {
    const text = this.citedTitle();
    if (this.analytic() && this.shortMode) return text;
    if (!this.shortMode) {
      const form = this.style.titleFormFor(this.style.kindFor(this.model.type));
      if (form) {
        return new Template(form, this.punctuation).evaluate({
          title: field(text !== "", text),
        });
      }
    }
    return `${this.style.titleOpen}${text}${this.style.titleClose}`;
  }

  private citedTitle(): string {
    const designation = this.designationText();
    const main = this.mainTitle();
    if (designation === "" || main.startsWith(designation)) return main;
    if (main === "") return designation;
    return `${designation} ${main}`;
  }

  private designationText(): string {
    if (!this.standardKind()) return "";
    const el = new Designation(this.model, {
      style: this.style, i18n: this.i18n, short: this.shortMode,
      kind: this.kind,
    });
    return el.present() ? el.render() : "";
  }

  private standardKind(): boolean {
    return (this.kind ?? this.style.kindFor(this.model.type)) === "standard";
  }

  private analytic(): boolean {
    return ["component_part", "serial_part"].includes(
      this.style.kindFor(this.model.type),
    );
  }

  private mainTitle(): string {
    const titles = asArray(this.model.title as { type?: string; language?: unknown }[]);
    let mains = titles.filter((x) => x.type === "main");
    if (mains.length === 0) mains = titles.filter((x) => x.type === null || x.type === undefined);
    if (mains.length === 0) mains = titles;
    const first = this.titlesInLang(mains)[0];
    return localized(first);
  }
}

// ---- Edition -----------------------------------------------------------

const WORD_EDITION_KINDS = [
  "monograph", "component_part", "serial_part", "report", "standard",
  "cartographic", "audiovisual", "graphic", "music", "archival",
];

export class Edition extends Element {
  present(): boolean {
    return this.raw() !== "";
  }

  render(): string {
    const raw = this.raw();
    if (/^[a-zA-Z]/.test(raw)) return raw;
    if (!this.wordEdition()) return `${this.i18n.label("version")} ${raw}`;
    const word = this.i18n.label(`edition_${this.number()}`);
    if (word !== `edition_${this.number()}`) return word;
    const ordinal = this.localeTemplate("edition_ordinal", this.number());
    if (ordinal) return ordinal;
    return this.cardinalForm() ||
      `${this.ordinalize(this.number())} ${this.i18n.label("edition")}`;
  }

  cardinalForm(): string | null {
    return this.localeTemplate("edition_cardinal", this.number()) ||
      this.localeTemplate("version_cardinal", this.number());
  }

  private localeTemplate(key: string, value: number): string | null {
    const raw = this.i18n.label(key);
    if (raw === key || !raw.includes("{{")) return null;
    if (raw.includes("ordinal_word")) {
      let word = this.i18n.label(`ordinal_word_${value}`);
      if (word === `ordinal_word_${value}`) word = this.ordinalize(value);
      return raw.replace(/\{\{\s*var1[^}]*\}\}/g, word);
    }
    return raw.split("{{ var1 }}").join(String(value));
  }

  private wordEdition(): boolean {
    return this.number() > 0 && WORD_EDITION_KINDS.includes(this.itemKind());
  }

  private source(): Rec {
    if (!["component_part", "serial_part", "webdoc"].includes(this.itemKind())) {
      return this.model;
    }
    if (this.model.edition !== undefined && this.model.edition !== null) {
      return this.model;
    }
    return hostOf(this.model) ?? this.model;
  }

  private raw(): string {
    const ed = (this.source() as Record<string, any>).edition;
    if (ed === undefined || ed === null) return "";
    if (typeof ed === "object") {
      const num = (ed as Record<string, unknown>).number;
      const content = (ed as Record<string, unknown>).content;
      if (num !== undefined && num !== null && String(num) !== "") return String(num);
      return content !== undefined && content !== null ? contentOf(content) : "";
    }
    return String(ed);
  }

  private number(): number {
    const raw = this.raw();
    if (!/^-?\d+$/.test(raw)) return 0;
    const n = parseInt(raw, 10);
    return Number.isNaN(n) ? 0 : n;
  }

  private ordinalize(num: number): string {
    return `${num}${this.ordinalSuffix(num)}`;
  }

  private ordinalSuffix(num: number): string {
    const mod100 = num % 100;
    if (mod100 >= 11 && mod100 <= 13) return "th";
    switch (num % 10) {
      case 1: return "st";
      case 2: return "nd";
      case 3: return "rd";
      default: return "th";
    }
  }
}

// ---- Medium ------------------------------------------------------------

export class Medium extends Element {
  present(): boolean {
    return this.medium() !== "";
  }

  render(): string {
    return this.medium();
  }

  private medium(): string {
    const m = this.model.medium as Record<string, any> | string | undefined;
    const genre = typeof m === "object" && m !== null ? contentOf(m.genre) : "";
    const lead = this.i18n.punctFetch("medium-lead-space", " ");
    if (genre !== "") return `${lead}[${genre}]`;
    const key = `medium_${this.model.type}`;
    const label = this.i18n.label(key);
    return label === key ? "" : `${lead}${label}`;
  }
}

// ---- Series ------------------------------------------------------------

export class Series extends Element {
  present(): boolean {
    return this.seriesTitle() !== "";
  }

  render(): string {
    const form = this.seriesForm();
    if (form && form !== "") {
      return new Template(form, this.punctuation).evaluate({
        seriestitle: field(this.seriesTitle() !== "", this.seriesTitle()),
        seriesnumber: field(this.number() !== "", this.number()),
        seriesrun: field(this.run() !== "", this.run()),
      });
    }
    const base = `${this.style.titleOpen}${this.seriesTitle()}${this.style.titleClose}`;
    if (this.number() === "") return base;
    const label = this.i18n.label("series_no");
    return label === ""
      ? `${base} ${this.number()}`
      : `${base}, ${label} ${this.number()}`;
  }

  private carriesOwn(): boolean {
    return asArray(this.model.series).length > 0;
  }

  private source(): Rec {
    if (!["component_part", "serial_part", "webdoc"].includes(this.itemKind())) {
      return this.model;
    }
    if (this.carriesOwn()) return this.model;
    return hostOf(this.model) ?? this.model;
  }

  private seriesRec(): Record<string, any> | undefined {
    return asArray((this.source() as Record<string, any>).series)[0];
  }

  private seriesTitle(): string {
    const s = this.seriesRec();
    if (!s) return "";
    return this.titlesInLang(asArray(s.title) as { language?: unknown }[])
      .map((t) => localized(t)).join(" ").trim();
  }

  private number(): string {
    const s = this.seriesRec();
    return s && s.number !== undefined && s.number !== null ? String(s.number) : "";
  }

  private run(): string {
    const s = this.seriesRec();
    return s && s.run !== undefined && s.run !== null ? String(s.run) : "";
  }

  private seriesForm(): string | undefined {
    const variant = this.style.perType.find((t) =>
      t.type === this.style.kindFor(this.model.type)
    );
    return variant?.series || this.style.templates.series;
  }
}

// ---- Production --------------------------------------------------------

export class Production extends Element {
  present(): boolean {
    return this.places().length > 0 || this.publishers().length > 0 ||
      this.noPlaceDeclared();
  }

  render(): string {
    const form = this.productionForm();
    if (form && form !== "") {
      return new Template(form, this.punctuation).evaluate({
        production: field(true, this.renderProduction()),
      });
    }
    return this.renderProduction();
  }

  renderProduction(): string {
    if (this.publisherFirst()) {
      if (this.places().length === 0 && this.noPlaceDeclared()) {
        return this.noPlaceProductionPublisherFirst();
      }
      return [this.publishers().join("; "),
        this.places().map((p) => this.cjkPlace(p)).join("; ")]
        .filter((s) => s !== "").join(this.productionSep());
    }
    if (this.places().length === 0 && this.noPlaceDeclared()) {
      return this.noPlaceProduction();
    }
    return [this.places().map((p) => this.cjkPlace(p)).join("; "),
      this.publishers().join("; ")]
      .filter((s) => s !== "").join(this.productionSep());
  }

  private cjkPlace(place: string): string {
    const sep = this.i18n.punctFetch("cjk-latin-separator", "");
    return sep === "" ? place : place.split(", ").join(sep);
  }

  private productionForm(): string | undefined {
    const kind = this.style.kindFor(this.model.type);
    return this.style.perType.find((t) =>
      t.type === kind && t.production !== undefined && t.production !== ""
    )?.production;
  }

  private publisherFirst(): boolean {
    return this.i18n.punctFetch("production_order", "") === "publisher_first";
  }

  private productionSep(): string {
    return this.i18n.punctFetch("production_sep", ": ");
  }

  private noPlaceProductionPublisherFirst(): string {
    const label = this.i18n.label("no_place");
    if (label === "" || label === "no_place") return "";
    const pubs = this.publishers().join("; ");
    return pubs === "" ? label : `${pubs}, ${label}`;
  }

  private noPlaceProduction(): string {
    const label = this.i18n.label("no_place");
    if (label === "" || label === "no_place") return "";
    const pubs = this.publishers().join("; ");
    return pubs === ""
      ? `${label}${this.productionSep()}`.trimEnd()
      : `${label}${this.productionSep()}${pubs}`;
  }

  private noPlaceDeclared(): boolean {
    return this.style.typeTemplateFor(this.itemKind())?.noPlace === true;
  }

  private carriesOwn(): boolean {
    return asArray(this.model.place).length > 0 ||
      this.contributors("publisher").length > 0;
  }

  private source(): Rec {
    if (!["component_part", "serial_part", "webdoc"].includes(this.itemKind())) {
      return this.model;
    }
    if (this.carriesOwn()) return this.model;
    return hostOf(this.model) ?? this.model;
  }

  private places(): string[] {
    return asArray((this.source() as Record<string, any>).place)
      .map((p: Record<string, any>) => {
        const structured = [
          contentOf(p?.city),
          ...asArray(p?.region).map((r: unknown) => contentOf(r)),
          ...asArray(p?.country).map((c: unknown) => contentOf(c)),
        ].filter((c: string) => c.trim() !== "");
        if (structured.length === 0) {
          return contentOf(p?.formatted_place ?? p?.formattedPlace);
        }
        return structured.join(", ");
      })
      .filter((c: string) => c !== "");
  }

  private publishers(): string[] {
    return this.contributors("publisher", this.source()).map((c) =>
      asArray(c.organization?.name).map((n: unknown) => localized(n))
        .filter((s: string) => s !== "").join(", ")
    ).filter((s: string) => s !== "");
  }
}

// ---- PubDate -----------------------------------------------------------

export class PubDate extends Element {
  present(): boolean {
    return this.render() !== "";
  }

  render(): string {
    return this.range() ?? (this.year() !== null ? String(this.year()) : "");
  }

  private carriesOwn(): boolean {
    const dates = asArray(this.model.date as { type?: string }[]);
    return dates.some((d) => d.type === "published") ||
      dates.some((d) => d.type === null || d.type === undefined);
  }

  private source(): Rec {
    if (!["component_part", "serial_part", "webdoc"].includes(this.itemKind())) {
      return this.model;
    }
    if (this.carriesOwn()) return this.model;
    return hostOf(this.model) ?? this.model;
  }

  private publicationDate(): Record<string, any> | undefined {
    const dates = asArray((this.source() as Record<string, any>).date) as Record<string, any>[];
    return dates.find((d) => d.type === "published") ??
      dates.find((d) => d.type === null || d.type === undefined) ??
      dates.find((d) => d.type === "created") ??
      dates.find((d) => d.type === "issued") ??
      dates.find((d) => d.type === "circulated");
  }

  private value(): unknown {
    const d = this.publicationDate();
    if (!d) return undefined;
    return d.from ?? d.at ?? d.to;
  }

  private yearOfDate(v: unknown): number | null {
    const m = /\d{4}/.exec(contentOf(v));
    return m ? parseInt(m[0], 10) : null;
  }

  private range(): string | null {
    const d = this.publicationDate();
    if (!d) return null;
    const dash = this.i18n.label("date_range");
    if (d.from && d.to) {
      const fy = this.yearOfDate(d.from);
      const ty = this.yearOfDate(d.to);
      if (fy === null) return null;
      if (ty === null || fy === ty) return String(fy);
      return `${fy}${dash}${ty}`;
    }
    if (d.from && ["continuing", "serial_part", "online", "webdoc"]
      .includes(this.itemKind())) {
      const fy = this.yearOfDate(d.from);
      return fy === null ? null : `${fy}${dash}`;
    }
    return null;
  }

  private year(): number | null {
    return this.yearOfDate(this.value());
  }
}

// ---- Identifier --------------------------------------------------------

const INTERNAL_TYPES = ["metanorma", "metanorma-ordinal", "metanorma-objid"];
const BESIDE_THE_DESIGNATION = /^(?:IS[A-Z]{2,4}|DOI)$/;

export class Identifier extends Element {
  present(): boolean {
    return this.identifiers().length > 0;
  }

  render(): string {
    const ids = this.identifiers();
    if (ids.length === 0) return "";
    const shown = this.style.templates.identifierMode === "first"
      ? ids.slice(0, 1)
      : ids;
    return shown.map((d) => this.renderId(d))
      .join(this.i18n.punctFetch("identifier_join", ". "));
  }

  renderId(docidentifier: Record<string, any>): string {
    return IdentifierKinds.render(docidentifier);
  }

  designation(): Record<string, any>[] {
    if (this.model.type !== "standard") return [];
    const candidates = this.candidateIdentifiers();
    const primary = candidates.filter((d) => d.primary === true);
    if (primary.length === 0) return candidates.slice(0, 1);
    if (primary.length === 1) return primary;
    return primary.map((id) => this.designationIdentifier(id));
  }

  private designationIdentifier(id: Record<string, any>): Record<string, any> {
    if (id.type !== "ISO") return id;
    const ref = this.candidateIdentifiers().find((candidate) =>
      candidate.type === "iso-reference" &&
      contentOf(candidate.content).startsWith(contentOf(id.content)) &&
      contentOf(candidate.content).length > contentOf(id.content).length
    );
    return ref ?? id;
  }

  designationText(): string {
    return this.designation().map((d) => this.renderId(d)).join(" | ");
  }

  private identifiers(): Record<string, any>[] {
    return this.cited(this.candidateIdentifiers());
  }

  private cited(candidates: Record<string, any>[]): Record<string, any>[] {
    if (this.model.type !== "standard") return candidates;
    if (this.standardKind()) return this.besideTheDesignation(candidates);
    return this.designation();
  }

  private standardKind(): boolean {
    const kind = this.kind ?? this.style.kindFor(this.model.type);
    return kind === "standard";
  }

  private besideTheDesignation(
    candidates: Record<string, any>[],
  ): Record<string, any>[] {
    return candidates.filter((d) =>
      BESIDE_THE_DESIGNATION.test(String(d.type ?? ""))
    );
  }

  private candidateIdentifiers(): Record<string, any>[] {
    return asArray(this.model.docidentifier as Record<string, any>[]).filter((d) =>
      !INTERNAL_TYPES.includes(String(d.type)) &&
      contentOf(d.scope) === "" && contentOf(d.content).trim() !== ""
    );
  }
}

export const IdentifierKinds: {
  render(d: Record<string, any>): string;
} = {
  render(d) {
    const type = String(d.type ?? "");
    const content = contentOf(d.content);
    switch (type) {
      case "DOI":
        return `https://doi.org/${content}`;
      case "ISBN":
        return `ISBN ${content}`;
      case "ISSN":
        return `ISSN ${content}`;
      case "URN":
      case "MRN":
        return content;
      default:
        return content;
    }
  },
};

// ---- Location ----------------------------------------------------------

export class Location extends Element {
  present(): boolean {
    return this.uri().text !== "";
  }

  render(): string {
    const { text, fromAccess } = this.uri();
    if (fromAccess) {
      return `${this.i18n.label("at_url")} ${text}`.trim();
    }
    let out = text;
    const form = this.uriForm();
    if (typeof form === "string" && form !== "") {
      out = new Template(form, this.punctuation).evaluate({
        uri: field(text !== "", text),
      });
    }
    const label = this.shortMode ? "" : `${this.i18n.label("available_from")} `;
    return `${label}${out}`.trim();
  }

  private uriForm(): string | null {
    if (this.shortMode) {
      const shortForm = this.style.templates.uriShort ?? "";
      return shortForm === "" ? null : shortForm;
    }
    return this.style.templates.uri ?? null;
  }

  private uri(): { text: string; fromAccess: boolean } {
    const fromAccess = asArray(this.model.accesslocation as unknown[])
      .map((a) => contentOf(a)).filter((s) => s !== "");
    if (fromAccess.length > 0) {
      return { text: fromAccess[0]!, fromAccess: true };
    }
    const uris = asArray(this.model.source as Record<string, any>[]).filter((u) =>
      contentOf(u?.content).trim() !== ""
    );
    const preferred = uris.find((u) => u.type === "citation") ??
      uris.find((u) => u.type === "attachment") ??
      uris.find((u) => u.type === "src") ?? uris[0];
    return { text: escapeHtml(contentOf(preferred?.content)), fromAccess: false };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---- Extent / Numeration ------------------------------------------------

export class Extent extends Element {
  present(): boolean {
    return this.render() !== "";
  }

  render(): string {
    const groups = [this.numeration(), this.pageRange()].filter((g) => g !== "");
    return groups.join(this.groupSep());
  }

  private unit(type: string, value: string): string {
    const label = this.i18n.label(type);
    return label.includes("%") ? label.split("%").join(value) : `${label} ${value}`;
  }

  private groupSep(): string {
    return this.punctuation.serialSeparator;
  }

  private numeration(): string {
    return ["volume", "issue"].map((type) => {
      const loc = this.localities().find((l) => l.type === type);
      if (!loc || contentOf(loc.referenceFrom) === "") return null;
      return this.unit(type, contentOf(loc.referenceFrom));
    }).filter((s): s is string => s !== null).join(this.groupSep());
  }

  private pageRange(): string {
    const loc = this.localities().find((l) => l.type === "page");
    if (!loc) return "";
    const from = contentOf(loc.referenceFrom);
    const to = contentOf(loc.referenceTo);
    if (to === "" || to === from) return this.unit("page", from);
    const range = `${from}${this.i18n.label("date_range")}${to}`;
    return this.unit("pages", range);
  }

  private localities(): Record<string, any>[] {
    return asArray(this.model.extent as Record<string, any>[]).flatMap((e) => [
      ...asArray(e.locality as Record<string, any>[]),
      ...asArray(e.locality_stack as Record<string, any>[]).flatMap((s) =>
        asArray(s.locality as Record<string, any>[])
      ),
    ]);
  }
}

export class Numeration extends Extent {}

// ---- ComponentPart -----------------------------------------------------

export const HOST_RELATION_TYPES = ["partOf", "includedIn"];

export function hostOf(model: Rec): Rec | undefined {
  const rel = asArray(model.relation as Record<string, any>[]).find((r) =>
    HOST_RELATION_TYPES.includes(String(r.type))
  );
  return rel?.bibitem as Rec | undefined;
}

export class ComponentPart extends Element {
  present(): boolean {
    return this.hostTitleText() !== "";
  }

  render(): string {
    if (this.hostTitleText() === "") return "";
    return `${this.lead()}${this.hostCreator()}${this.hostTitle()}`;
  }

  protected host(): Rec | undefined {
    return hostOf(this.model);
  }

  protected lead(): string {
    if (!["component_part", "webdoc"].includes(this.itemKind())) return "";
    const label = this.i18n.label("in");
    return label === "" ? "" : `${label}${this.punctuation.separatorSpace}`;
  }

  private relation(): Record<string, any> | undefined {
    return asArray(this.model.relation as Record<string, any>[]).find((r) =>
      HOST_RELATION_TYPES.includes(String(r.type))
    );
  }

  private hostTitleText(): string {
    const host = this.host();
    if (!host) return localized(this.relation()?.description);
    return this.titlesInLang(asArray(host.title as { language?: unknown }[]) as any)
      .map((t) => localized(t)).join(" ").trim();
  }

  private hostTitle(): string {
    return `${this.style.titleOpen}${this.hostTitleText()}${this.style.titleClose}`;
  }

  private hostCreator(): string {
    const host = this.host();
    if (!host) return "";
    const creator = new Creator(host, {
      style: this.style, i18n: this.i18n, short: this.shortMode,
    });
    if (!creator.present()) return "";
    return `${creator.namesText()}${creator.roleMarker()}. `;
  }
}

// ---- Size --------------------------------------------------------------

export class Size extends Element {
  present(): boolean {
    return this.values().length > 0;
  }

  render(): string {
    return this.values().map((v) => this.renderValue(v)).join(", ");
  }

  private values(): unknown[] {
    const size = this.model.size as Record<string, any> | string | undefined;
    if (!size) return [];
    if (typeof size === "string") return [size];
    return asArray(size.value as unknown[]);
  }

  private renderValue(value: unknown): string {
    if (typeof value === "string") return value;
    const rec = value as Record<string, any>;
    const content = contentOf(rec.content);
    if (content === "") return "";
    const type = rec.type;
    if (!type) return content;
    const key = `size_${type}`;
    const unit = this.i18n.label(key);
    if (unit === key) return content;
    if (unit.includes("%")) return unit.split("%").join(content);
    return `${unit}${this.i18n.punctFetch("size-join", " ")}${content}`;
  }
}

// ---- Access ------------------------------------------------------------

export class Access extends Element {
  present(): boolean {
    return this.dateText() !== "";
  }

  render(): string {
    return `[${this.i18n.label("viewed")}: ${this.dateText()}]`;
  }

  protected dateText(): string {
    const d = asArray(this.model.date as Record<string, any>[]).find((x) =>
      x.type === "accessed"
    );
    if (!d) return "";
    const value = String(d.at ?? d.from ?? d.to ?? "");
    const parts = value.split("-");
    if (parts.length === 3) {
      const year = parseInt(parts[0]!, 10);
      const month = parseInt(parts[1]!, 10);
      const day = parseInt(parts[2]!, 10);
      return `${this.month(month)} ${day}, ${year}`;
    }
    if (parts.length === 2) {
      return `${this.month(parseInt(parts[1]!, 10))} ${parts[0]}`;
    }
    return value;
  }

  private month(num: number): string {
    return this.i18n.label(`month_${num}`);
  }
}

// ---- Stddoc ------------------------------------------------------------

export class Stddoc extends Element {
  present(): boolean {
    return this.body() !== "";
  }

  render(): string {
    return this.body();
  }

  private body(): string {
    const orgs = ["publisher", "authorizer"].flatMap((role) =>
      this.contributors(role).map((c) => {
        const base = asArray(c.organization?.name)
          .map((n: unknown) => localized(n)).join(", ");
        return base;
      })
    ).filter((s) => s !== "");
    if (orgs.length > 0) return orgs.join("; ");
    const stage = contentOf((this.model.status as Record<string, any> | undefined)?.stage?.content);
    return stage === "" ? "" : stage.charAt(0).toUpperCase() + stage.slice(1);
  }
}

// ---- Status ------------------------------------------------------------

export class Status extends Element {
  stageText(): string {
    const raw = contentOf((this.model.status as Record<string, any> | undefined)?.stage?.content);
    if (raw === "" || /^\d/.test(raw)) return "";
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  present(): boolean {
    const stage = this.stageText();
    return stage !== "" && !["published", "retired"].includes(stage.toLowerCase());
  }

  render(): string {
    return this.standardKind() ? this.stageText() : ` (${this.stageText()})`;
  }

  protected standardKind(): boolean {
    return (this.kind ?? this.style.kindFor(this.model.type)) === "standard";
  }
}

// ---- Authorizer --------------------------------------------------------

export class Authorizer extends Element {
  present(): boolean {
    return this.authorizerName() !== "";
  }

  render(): string {
    const form = this.authorizerForm();
    if (form && form !== "") {
      return new Template(form, this.punctuation).evaluate({
        authorizer: field(true, this.authorizerName()),
      });
    }
    return this.authorizerName();
  }

  private authorizerForm(): string | undefined {
    const kind = this.style.kindFor(this.model.type);
    return this.style.perType.find((t) =>
      t.type === kind && t.authorizer !== undefined && t.authorizer !== ""
    )?.authorizer;
  }

  private authorizerName(): string {
    for (const c of this.contributors("authorizer")) {
      const name = asArray(c.organization?.name).map((n: unknown) => localized(n))
        .join(", ");
      if (name !== "") return name;
    }
    return "";
  }
}

// ---- Citeid ------------------------------------------------------------

export class Citeid extends Element {
  present(): boolean {
    return new Identifier(this.model, {
      style: this.style, i18n: this.i18n, short: this.shortMode, kind: this.kind,
    }).present();
  }

  render(): string {
    const idEl = new Identifier(this.model, {
      style: this.style, i18n: this.i18n, short: this.shortMode, kind: this.kind,
    });
    const text = this.model.type === "standard"
      ? idEl.designationText()
      : idEl.render();
    const statusEl = new Status(this.model, {
      style: this.style, i18n: this.i18n, short: this.shortMode, kind: this.kind,
    });
    const stage = statusEl.present() ? statusEl.render() : "";
    return stage === "" ? `${text},` : `${text}${stage},`;
  }
}

// ---- Updated -----------------------------------------------------------

export class Updated extends Element {
  present(): boolean {
    return this.raw() !== "";
  }

  render(): string {
    return `[${this.raw()}]`;
  }

  nested(): string {
    const raw = this.raw();
    const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(raw);
    if (!m) return `[${raw}]`;
    const month = this.i18n.label(`month_${parseInt(m[2]!, 10)}`);
    return ` (${this.i18n.label("updated")} ${month} ${m[1]})`;
  }

  private raw(): string {
    const d = asArray(this.model.date as Record<string, any>[]).find((x) =>
      x.type === "updated"
    );
    if (!d) return "";
    return contentOf(d.at ?? d.from ?? d.to);
  }
}

// ---- Designation -------------------------------------------------------

export class Designation extends Element {
  present(): boolean {
    return this.identifierElement().designation().length > 0;
  }

  render(): string {
    return this.identifierElement().designationText();
  }

  private identifierElement(): Identifier {
    return new Identifier(this.model, {
      style: this.style, i18n: this.i18n, short: this.shortMode, kind: this.kind,
    });
  }
}

// ---- Contributor -------------------------------------------------------

const CONTRIBUTOR_PRINCIPAL_ROLES = [
  "author", "editor", "composer", "photographer", "artist", "illustrator",
  "performer", "publisher", "authorizer", "distributor",
];

export class ContributorElement extends Element {
  present(): boolean {
    return this.subsidiaries().length > 0;
  }

  render(): string {
    const creator = new Creator(this.model, {
      style: this.style, i18n: this.i18n, short: false, kind: this.kind,
    });
    return this.subsidiaries().map((c) =>
      `${creator.subsequentName(c)} (${this.role(c)})`
    ).join("; ");
  }

  private subsidiaries(): Record<string, any>[] {
    return asArray(this.model.contributor as Record<string, any>[]).filter((c) => {
      const roles = this.roles(c);
      return roles.length > 0 &&
        roles.some((r) => !CONTRIBUTOR_PRINCIPAL_ROLES.includes(r));
    });
  }

  private roles(contributor: Record<string, any>): string[] {
    return asArray(contributor.role).map((r: any) =>
      typeof r === "string" ? r : String(r?.type ?? "")
    );
  }

  private role(contributor: Record<string, any>): string {
    const type = this.roles(contributor).find((r) =>
      !CONTRIBUTOR_PRINCIPAL_ROLES.includes(r)
    ) ?? "";
    const key = `role_${type}`;
    const label = this.i18n.label(key);
    return label === key ? type : label;
  }
}

// ---- Rights ------------------------------------------------------------

export class Rights extends Element {
  present(): boolean {
    return this.render() !== "";
  }

  render(): string {
    return [this.copyright(), this.licenses()].filter((s) => s !== "").join(". ");
  }

  private copyright(): string {
    const entry = asArray(this.model.copyright as Record<string, any>[])[0];
    if (!entry) return "";
    const years = [entry.from, entry.to].filter((y) => y !== undefined && y !== null)
      .map((y) => String(y)).filter((y) => y !== "");
    const owners = this.owners(entry);
    if (years.length === 0 && owners === "") return "";
    const year = years.length > 1
      ? years.join(this.i18n.label("date_range"))
      : (years[0] ?? "");
    return [`© ${year}`.trim(), owners].filter((s) => s !== "").join(" ");
  }

  private owners(entry: Record<string, any>): string {
    return asArray(entry.owner as Record<string, any>[]).map((owner) => {
      if (owner.organization) {
        return asArray(owner.organization.name).map((n: unknown) => localized(n))
          .join(", ");
      }
      return this.completename(owner.person);
    }).filter((s) => s !== "").join("; ");
  }

  private completename(person: Record<string, any> | undefined): string {
    if (!person?.name) return "";
    const name = localized(person.name.completename);
    if (name !== "") return name;
    return [
      localized(person.name.surname),
      ...asArray(person.name.forename).map((f: unknown) => localized(f)),
    ].filter((s) => s !== "").join(", ");
  }

  private licenses(): string {
    const list = asArray(this.model.license as unknown[]).map((l) => String(l))
      .filter((l) => l.trim() !== "");
    if (list.length === 0) return "";
    return `${this.i18n.label("license")}: ${list.join(", ")}`;
  }
}

// ---- Relation ----------------------------------------------------------

const HOST_KINDS = [
  "component_part", "serial_part", "webdoc", "dataset", "social",
  "unpublished",
];

export class Relation extends Element {
  present(): boolean {
    return this.relations().length > 0;
  }

  render(): string {
    return this.relations().map((r) => this.entry(r))
      .filter((s): s is string => s !== null).join(" ");
  }

  private relations(): Record<string, any>[] {
    return asArray(this.model.relation as Record<string, any>[]).filter((r) =>
      !(r.type === null || r.type === undefined ||
        (HOST_KINDS.includes(this.itemKind()) &&
          HOST_RELATION_TYPES.includes(String(r.type))))
    );
  }

  private entry(relation: Record<string, any>): string | null {
    const description = asArray(relation.description).map((d) => localized(d))
      .join(" ").trim();
    const reference = this.referenceFor(relation.bibitem as Rec | undefined);
    if (description === "" && reference === "") return null;
    const label = description === "" ? this.labelFor(String(relation.type)) : description;
    return reference === "" ? label : `${label}: ${reference}`;
  }

  private labelFor(type: string): string {
    const key = `relation_${type}`;
    const label = this.i18n.label(key);
    if (label !== key) return label;
    return type.replace(/([A-Z])/g, (_, c) => ` ${String(c).toLowerCase()}`)
      .replace(/^[a-z]/, (c) => c.toUpperCase());
  }

  private referenceFor(bibitem: Rec | undefined): string {
    if (!bibitem) return "";
    const kind = this.style.kindFor(bibitem.type);
    const template = this.style.templateFor(kind)
      .replace(/\{\{\s*relation\s*\}\}\.?\s*/g, "");
    // The host reference is built from the same element vocabulary; the
    // fields module supplies it (avoiding a cycle via a lazy import).
    const fieldsMod = relationFieldsHook;
    if (!fieldsMod) return "";
    const out = new Template(template, this.punctuation).evaluate(
      fieldsMod(bibitem, this.style, this.i18n),
    );
    return out;
  }
}

// The fields module registers its builder here at load (it imports this
// module, so the dependency flows one way).
type FieldsBuilder = (
  rec: Rec,
  style: Style,
  i18n: I18n,
) => Record<string, Field>;
export let relationFieldsHook: FieldsBuilder | null = null;
export function setRelationFieldsHook(fn: FieldsBuilder): void {
  relationFieldsHook = fn;
}

// ---- element lookup ----------------------------------------------------

export const ELEMENT_SLOTS = [
  "creator", "title", "edition", "medium", "series", "production", "date",
  "numeration", "component_part", "identifier", "location", "size", "extent",
  "access", "stddoc", "status", "citeid", "authorizer", "updated",
  "designation", "contributor", "rights", "relation",
] as const;

const ELEMENT_CLASSES: Record<string, new (model: Rec, opts: ElOpts) => Element> = {
  creator: Creator,
  title: TitleElement,
  edition: Edition,
  medium: Medium,
  series: Series,
  production: Production,
  date: PubDate,
  identifier: Identifier,
  location: Location,
  numeration: Numeration,
  component_part: ComponentPart,
  size: Size,
  extent: Extent,
  access: Access,
  stddoc: Stddoc,
  status: Status,
  authorizer: Authorizer,
  citeid: Citeid,
  updated: Updated,
  designation: Designation,
  contributor: ContributorElement,
  rights: Rights,
  relation: Relation,
};

export function buildElement(
  name: string,
  model: Rec,
  opts: ElOpts,
): Element | null {
  const Klass = ELEMENT_CLASSES[name];
  return Klass ? new Klass(model, opts) : null;
}
