// A citation template as declared in a style instance: literal text
// interleaved with {{slot}} placeholders resolved against the ISO 690
// data element inventory. A leading literal attaches to its element and a
// literal between two slots is the trailing separator of the element
// before it, so an absent field never orphans punctuation around it.
// Parenthetical and bracketed groups balance on the template's own literal
// delimiters, and the punctuation profile cleans the assembled citation.
// (Port of relaton-render's Iso690::Template.)

import { Punctuation } from "./punctuation.js";

export interface Field {
  present: boolean;
  text: string;
}

export function field(present: boolean, text: string): Field {
  return { present, text };
}

const SLOT = /\{\{\s*([\w-]+)\s*\}\}/;
// The template's literal group delimiters: parenthetical and bracketed
// pairs, ASCII and fullwidth (CJK). They balance on the template alone —
// data text (a series run "(N.S.)", a date "[2018-11]") carries delimiters
// of its own that are no part of the template's group structure.
const GROUP_CLOSE_RUN = /^[）)\]］〕]+/;
const GROUP_CLOSE_HEAD = /^[）)\]］〕]/;
const GROUP_PART = /^[）)\]］〕]|[（(\[［〔]$/;
const GROUP_OPEN = /[（(\[［〔]$/;
const GROUP_OPEN_SPLIT = /^(.*)([（(\[［〔])$/;
// Each closing delimiter and the opening it pairs with.
const GROUP_PAIRS: Record<string, string> = {
  ")": "(",
  "）": "（",
  "]": "[",
  "］": "［",
  "〕": "〔",
};

type Chunk =
  | { kind: "text"; value: string }
  | { kind: "slot"; value: string };

function normalise(slot: string): string {
  return slot.replace(/_/g, "").toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// String#count semantics: occurrences of any character in the set.
function countSet(text: string, chars: string): number {
  let n = 0;
  for (const ch of text) {
    if (chars.includes(ch)) n += 1;
  }
  return n;
}

export class Template {
  private chunks: Chunk[] = [];
  private terminator = "";
  private readonly punctuation: Punctuation;

  constructor(source: string, punctuation: Punctuation = new Punctuation()) {
    this.punctuation = punctuation;
    this.scan(source ?? "");
  }

  // The short cite renders the reference with the first-biblio marker
  // appended to its first component: the split marker follows the leading
  // run of present slots, before the first literal that follows it.
  evaluateShort(fieldsInput: Record<string, Field>, delim: string): string {
    const present = this.presentIndices(fieldsInput);
    if (present.length === 0) return "";

    const leadSlots: number[] = [];
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i]!;
      if (chunk.kind !== "slot" || !present.includes(i)) break;
      leadSlots.push(i);
    }
    let splitAt: number | null = leadSlots.length > 0
      ? leadSlots[leadSlots.length - 1]! + 1
      : null;

    let out = "";
    this.chunks.forEach((chunk, i) => {
      let text: string | null;
      if (chunk.kind === "slot") {
        const f = fieldsInput[normalise(chunk.value)];
        if (!f || !f.present) return;
        text = f.text;
      } else {
        if (!this.bridged(i, present)) return;
        text = chunk.value;
      }
      if (splitAt === i) {
        out += delim;
        splitAt = null;
      }
      if (text !== null) out += text;
    });
    if (splitAt === this.chunks.length) out += delim;
    return this.terminate(out).trimEnd();
  }

  evaluate(fieldsInput: Record<string, Field>): string {
    const present = this.presentIndices(fieldsInput);
    if (present.length === 0) return "";

    let out = "";
    // Parenthetical and bracketed groups balance on the template's literal
    // delimiters alone (GROUP_PAIRS). The pair a group renders is the
    // pack's nesting order at the group's depth: JIS nests （） → ［］ → 〔〕,
    // the Latin packs nest their single pair.
    const groupStack: string[] = [];
    this.chunks.forEach((chunk, i) => {
      if (chunk.kind === "slot") {
        const f = fieldsInput[normalise(chunk.value)];
        if (f && f.present) out += f.text;
        return;
      }
      const value = chunk.value;
      if (GROUP_CLOSE_HEAD.test(value)) {
        // Symmetric close: with no pending open the close delimiter drops,
        // and any trailing punctuation bridges normally.
        const closes = value.match(GROUP_CLOSE_RUN)![0];
        const emitted = Math.min(groupStack.length, closes.length);
        if (emitted > 0) {
          const popped = groupStack.splice(groupStack.length - emitted);
          out += popped.reverse().join("") + value.slice(closes.length);
        } else {
          const rest = value.replace(GROUP_CLOSE_RUN, "");
          // the trailing separator of a dropped group bridges as though
          // the group were never there
          if (rest !== "" && present.some((j) => j > i) &&
            this.groupGap(i, present)) {
            out += rest;
          }
        }
      } else if (GROUP_OPEN.test(value)) {
        // A literal opening a parenthetical or bracketed group
        // ("({{series}})", "[{{updated}}]", "。（{{series}}）") attaches its
        // opening delimiter to the slot it opens — the pair drops with an
        // absent element, while any leading punctuation bridges normally.
        const m = value.match(GROUP_OPEN_SPLIT)!;
        const lead = m[1] ?? "";
        const paren = m[2] ?? "";
        if (this.bridgedText(i, lead, present)) out += lead;
        if (present.includes(i + 1)) {
          if (groupStack.length === 0) {
            out += paren;
            // GROUP_PAIRS is keyed by the close: the value IS the open, so
            // the close of the written open is the key.
            const close = Object.keys(GROUP_PAIRS).find(
              (k) => GROUP_PAIRS[k] === paren,
            );
            if (close) groupStack.push(close);
          } else {
            const [open, close] = this.punctuation.pairAt(groupStack.length);
            out += open;
            groupStack.push(close);
          }
        }
      } else if (this.bridged(i, present) ||
        (value.includes("<") && present.some((j) => j < i))) {
        // markup attaches to the element it closes
        out += value;
      } else if (this.closePendingParen(out, value)) {
        out += value;
      }
    });
    // The terminator's leading closes close the open groups innermost
    // first, each in the pair its depth opened with; anything after the
    // run rides with appendTerminator. A close run longer than the open
    // groups keeps only the stack's closes — the excess had no open to
    // balance.
    const run = this.terminator.match(GROUP_CLOSE_RUN)?.[0] ?? "";
    if (groupStack.length > 0 && run.length > 0) {
      const emitted = Math.min(run.length, groupStack.length);
      const popped = groupStack.splice(groupStack.length - emitted);
      out += popped.reverse().join("");
      this.terminator = this.terminator.slice(run.length);
    }
    return this.terminate(out).trimEnd();
  }

  private scan(source: string): void {
    let rest = source;
    for (;;) {
      const slot = SLOT.exec(rest);
      if (slot === null) break;
      if (slot.index > 0) {
        this.chunks.push({ kind: "text", value: rest.slice(0, slot.index) });
      }
      this.chunks.push({ kind: "slot", value: slot[1] ?? "" });
      rest = rest.slice(slot.index + slot[0].length);
    }
    this.terminator = rest;
  }

  private presentIndices(fields: Record<string, Field>): number[] {
    const out: number[] = [];
    this.chunks.forEach((chunk, i) => {
      if (chunk.kind !== "slot") return;
      const f = fields[normalise(chunk.value)];
      if (f && f.present) out.push(i);
    });
    return out;
  }

  // The texts between this close and the last present slot are all
  // parenthetical- or bracketed-group parts (each dropped or partial);
  // with no present element to bridge from, nothing separates.
  private groupGap(index: number, present: number[]): boolean {
    const left = present.filter((i) => i < index).reduce(
      (a, b) => Math.max(a, b),
      -1,
    );
    if (left < 0) return false;
    return this.chunks.slice(left + 1, index).every((chunk) =>
      chunk.kind === "text" && GROUP_PART.test(chunk.value)
    );
  }

  // The leading punctuation of a paren-opening literal bridges per the
  // segment-join rule (a bare paren has no lead).
  private bridgedText(
    index: number,
    lead: string,
    present: number[],
  ): boolean {
    if (lead === "") return true;
    const firstSlot = this.chunks.findIndex((c) => c.kind === "slot");
    if (index < firstSlot) return present.includes(firstSlot);
    const left = present.filter((i) => i < index).reduce(
      (a, b) => Math.max(a, b),
      -1,
    );
    return left >= 0 && present.some((i) => i > index) &&
      !this.chunks.slice(left + 1, index).some((c) => c.kind === "text");
  }

  // A literal is the trailing separator of the element that precedes it:
  // it renders when that element renders and a later element renders, and
  // it is the FIRST literal of its gap. A leading literal (no slot
  // precedes it) attaches to the first slot, emitting only when that slot
  // is present.
  private bridged(index: number, present: number[]): boolean {
    const firstSlot = this.chunks.findIndex((c) => c.kind === "slot");
    if (index < firstSlot) return present.includes(firstSlot);
    const left = present.filter((i) => i < index).reduce(
      (a, b) => Math.max(a, b),
      -1,
    );
    return left >= 0 && present.some((i) => i > index) &&
      !this.chunks.slice(left + 1, index).some((c) => c.kind === "text");
  }

  // A template's paired literal ("({{production}})") closes even when
  // nothing follows the present element it wraps. Fullwidth parens (CJK)
  // pair the same way.
  private closePendingParen(out: string, value: string): boolean {
    const closes = Object.keys(GROUP_PAIRS);
    if (!closes.some((c) => value.startsWith(c))) return false;
    const opens = countSet(out, [...new Set(Object.values(GROUP_PAIRS))].join(""));
    const closeCount = countSet(out, closes.join(""));
    return opens > closeCount;
  }

  // 1.x punctuation cleanup, in the profile's own characters, then the
  // terminator: a fullwidth stack collapses without a space, the CJK packs
  // declaring none after their separators.
  private terminate(body: string): string {
    body = this.colonBeforePeriod(body);
    body = this.periodBeforeComma(body);
    body = this.commaBeforePeriod(body);
    body = this.stackedSeparators(body);
    body = this.doubledPeriod(body);
    body = this.colonBeforePeriod(body);
    body = this.emptyPairDropped(body);
    body = this.straySpaces(body);
    return this.appendTerminator(body);
  }

  private get colonRe(): string {
    return escapeRegExp(this.punctuation.colon);
  }
  private get periodRe(): string {
    return escapeRegExp(this.punctuation.period);
  }
  private get commaRe(): string {
    return escapeRegExp(this.punctuation.comma);
  }

  // A colon before a sentence period keeps its own spacing (": ." into
  // ": "): the no-place production's separator stays open.
  private colonBeforePeriod(body: string): string {
    return body.replace(
      new RegExp(`${this.colonRe}\\s*${this.periodRe}\\s*`, "g"),
      `${this.punctuation.colon}${this.punctuation.separatorSpace}`,
    );
  }

  // A sentence period before a comma yields to the comma — the serial
  // date owns the separator (", 2013" over ". , 2013"). The spaced form
  // is the Latin one; the CJK packs set no space, and there a period
  // following a word character is a name's initial and stands.
  private periodBeforeComma(body: string): string {
    const period = this.periodRe;
    const comma = this.commaRe;
    body = body.replace(new RegExp(`${period}\\s+${comma}`, "g"),
      this.punctuation.comma);
    return body.replace(
      new RegExp(`(?<!\\w)${period}\\s*${comma}`, "g"),
      this.punctuation.comma,
    );
  }

  // The reverse stack, unspaced: a comma's element went absent and the
  // sentence period stands.
  private commaBeforePeriod(body: string): string {
    return body.replace(
      new RegExp(`(?<!\\w)${this.commaRe}\\s*${this.periodRe}`, "g"),
      this.punctuation.sentenceSeparator,
    );
  }

  // Stacked separators around absent elements collapse into the sentence
  // separator (". : ." into ". ").
  private stackedSeparators(body: string): string {
    const sep = this.punctuation.separatorClass;
    if (sep === "") return body;
    return body.replace(
      new RegExp(`(?:(?:${sep})\\s+)+(?:${sep})`, "g"),
      this.punctuation.sentenceSeparator,
    );
  }

  // A ".." beside a slash is a parent-directory segment of a path or URI,
  // not a doubled sentence period.
  private doubledPeriod(body: string): string {
    const period = this.periodRe;
    return body.replace(
      new RegExp(`(?<!/)${period}\\s*${period}(?!/)`, "g"),
      this.punctuation.sentenceSeparator,
    );
  }

  // An empty pair left by an absent element drops: every grouped pair
  // (GROUP_PAIRS, ASCII and fullwidth, parenthetical and bracketed) and
  // the profile's own pair.
  private emptyPairDropped(body: string): string {
    const pairs: [string, string][] = Object.entries(GROUP_PAIRS).map((
      [close, open],
    ) => [open, close]);
    pairs.push([this.punctuation.openParen, this.punctuation.closeParen]);
    const seen = new Set<string>();
    let out = body;
    for (const [open, close] of pairs) {
      const key = `${open} ${close}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out = out.replace(
        new RegExp(`${escapeRegExp(open)}\\s*${escapeRegExp(close)}`, "g"),
        "",
      );
    }
    return out;
  }

  private straySpaces(body: string): string {
    return body.replace(/ +/g, " ").split(` ${this.punctuation.comma}`).join(
      this.punctuation.comma,
    );
  }

  private appendTerminator(body: string): string {
    const terminator = this.unbalancedClose(body, this.terminator);
    if (terminator.trim() === "") return body;
    if (!/[<\w]/.test(terminator) &&
      body.trimEnd().endsWith(terminator.trim())) {
      return body;
    }
    return `${body}${terminator}`;
  }

  // The terminator's closing delimiters stand only when the body opened
  // them (their opening died with an absent element); parenthetical and
  // bracketed pairs, ASCII and fullwidth, each counted against its own
  // opening (GROUP_PAIRS).
  private unbalancedClose(body: string, terminator: string): string {
    const close = terminator[0];
    if (close === undefined) return terminator;
    const open = GROUP_PAIRS[close];
    if (!open) return terminator;
    const opened = countSet(body, open) - countSet(body, close);
    const run = new RegExp(`^${escapeRegExp(close)}+`);
    if (opened > 0) {
      return terminator.replace(run, (closes) => closes.slice(0, opened));
    }
    return terminator.replace(run, "");
  }
}
