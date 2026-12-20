// The punctuation profile of a language pack: the characters a citation's
// separators and pairs take, and the space a separator carries after it.
// Every character is pack data (`punct:` in the language pack); the Latin
// set a pack departs from is the ISO 690 default and never an engine
// decision. The Japanese pack declares JIS Z 8301:2019's, whose fullwidth
// separators take no space after them, so its serial separator is "，" and
// not ", ". (Port of relaton-render's Iso690::Punctuation.)

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class Punctuation {
  readonly period: string;
  readonly comma: string;
  readonly colon: string;
  readonly semicolon: string;
  readonly openParen: string;
  readonly closeParen: string;
  readonly separatorSpace: string;
  private readonly punct: Record<string, unknown>;
  private readonly nesting: string[];

  constructor(
    punct: Record<string, unknown> = {},
    nesting: string[] = ["open-paren"],
  ) {
    this.punct = punct ?? {};
    this.nesting = nesting ?? ["open-paren"];
    this.period = this.fetch("period", ".");
    this.comma = this.fetch("comma", ",");
    this.colon = this.fetch("colon", ":");
    this.semicolon = this.fetch("semicolon", ";");
    this.openParen = this.fetch("open-paren", "(");
    this.closeParen = this.fetch("close-paren", ")");
    this.separatorSpace = this.fetch("separator-space", " ");
  }

  /** A list's separator, and a locality group's (ISO 690 clause 7.9):
   * the profile's comma with the space that follows a separator. */
  get serialSeparator(): string {
    return `${this.comma}${this.separatorSpace}`;
  }

  /** The end of a sentence: the profile's period with the same space. */
  get sentenceSeparator(): string {
    return `${this.period}${this.separatorSpace}`;
  }

  /** The separators the template cleanup collapses, whichever the
   * profile writes (a pack may decline a role, as JIS declines the
   * semicolon). */
  get separators(): string[] {
    return [this.period, this.comma, this.colon, this.semicolon]
      .filter((s) => s !== "");
  }

  /** The separator characters as one alternation, escaped. */
  get separatorClass(): string {
    return this.separators.map(escapeRegExp).join("|");
  }

  /** The bracket pairs in nesting order, resolved from the pack's
   * `nesting` list of open punct keys (each pair's close is the same
   * role's close- form; undeclared roles take the ASCII pair). */
  nestingPairs(): [string, string][] {
    return this.nesting.map((key) => {
      const role = String(key).replace(/^open-/, "");
      return [this.fetch(String(key), "("), this.fetch(`close-${role}`, ")")];
    });
  }

  /** The pair a group renders at a nesting depth; past the declared
   * order the innermost declared pair repeats. */
  pairAt(depth: number): [string, string] {
    const pairs = this.nestingPairs();
    return pairs[depth] ?? pairs[pairs.length - 1]!;
  }

  /** The closing parens a terminator may open with: the profile's
   * pair, and the ASCII pair a Latin-script template declares over a
   * non-Latin language pack. */
  get closing(): string[] {
    return [...new Set([this.closeParen, ")"])];
  }

  get opening(): string[] {
    return [...new Set([this.openParen, "("])];
  }

  // An empty declaration stands (the JIS profile's separator takes no
  // space): only an undeclared role takes the default.
  private fetch(key: string, fallback: string): string {
    const v = this.punct[key];
    return v === undefined || v === null ? fallback : String(v);
  }
}
