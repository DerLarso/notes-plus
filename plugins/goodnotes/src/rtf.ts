/*
 * The text of an RTF document, with its first font size and text colour,
 * and the same text split into styled runs. Older GoodNotes text boxes
 * (element kind 8) store their text as RTF written by Apple's text system.
 * Only the standard RTF words for character and paragraph style are read.
 */

export type RtfAlign = "left" | "center" | "right";

export interface RtfRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  /** 0..255 each; absent = the default colour. */
  color?: [number, number, number];
  /** In points (`\fs` counts half points). */
  fontSize?: number;
  /** The family name from the font table (`\fonttbl`). */
  font?: string;
}

export interface RtfText {
  text: string;
  /** In points (`\fs` counts half points). */
  fontSize?: number;
  /** 0..255 each */
  color?: [number, number, number];
  /** The font of the first visible text. */
  font?: string;
  /** The paragraph alignment of the first visible text. */
  align: RtfAlign;
  /** `text` as styled spans; their text joins to `text`. */
  runs: RtfRun[];
}

/** Groups whose content is not text. */
const DESTINATIONS = new Set(["colortbl", "stylesheet", "info", "pict", "header", "footer", "listtable", "listoverridetable", "themedata", "latentstyles"]);

const cp1252 = new TextDecoder("windows-1252");

// Justified text is drawn left-aligned: the app has no justify.
const ALIGN = new Map<string, RtfAlign>([
  ["ql", "left"],
  ["qj", "left"],
  ["qc", "center"],
  ["qr", "right"],
]);

interface State {
  skip: boolean;
  colors: boolean;
  /** Inside the font table: text is a font's name, up to `;`. */
  fonts: boolean;
  /** Characters to skip after `\u` (`\uc`). */
  uc: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** The `\fN`, `\cfN` and `\fsN` (half points) last set in this group. */
  font?: number;
  cf?: number;
  fs?: number;
  align?: RtfAlign;
}

export function parseRtf(src: string): RtfText {
  let text = "";
  let fontSize: number | undefined;
  let colorIndex: number | undefined;
  const colors: [number, number, number][] = [];
  const fonts = new Map<number, string>();
  let fontName = "";
  let rgb: [number, number, number] = [0, 0, 0];

  const runs: RtfRun[] = [];
  let runKey = "";
  let align: RtfAlign | undefined;

  let state: State = { skip: false, colors: false, fonts: false, uc: 1, bold: false, italic: false, underline: false, strike: false };
  const stack: State[] = [];
  let pendingSkip = 0;

  const emit = (s: string) => {
    if (state.skip) return;
    if (pendingSkip > 0) {
      pendingSkip--;
      return;
    }
    text += s;
    if (s.trim() && align === undefined) align = state.align ?? "left";
    const font = state.font === undefined ? undefined : fonts.get(state.font);
    const color = state.cf ? colors[state.cf] : undefined;
    const size = state.fs ? state.fs / 2 : undefined;
    const key = JSON.stringify([state.bold, state.italic, state.underline, state.strike, font, color, size]);
    if (runs.length && key === runKey) {
      runs[runs.length - 1].text += s;
    } else {
      runs.push({
        text: s,
        bold: state.bold,
        italic: state.italic,
        underline: state.underline,
        strikethrough: state.strike,
        ...(color ? { color } : {}),
        ...(size ? { fontSize: size } : {}),
        ...(font ? { font } : {}),
      });
      runKey = key;
    }
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "{") {
      stack.push(state);
      state = { ...state };
      i++;
      continue;
    }
    if (c === "}") {
      state = stack.pop() ?? state;
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      i++;
      continue;
    }
    if (state.colors && c === ";") {
      colors.push(rgb);
      rgb = [0, 0, 0];
      i++;
      continue;
    }
    if (c !== "\\") {
      // A skipped group in the table ({\*\falt ...}) names no font: its text must not
      // overwrite the name the entry has.
      if (state.fonts && !state.skip) {
        if (c === ";") {
          if (state.font !== undefined && fontName.trim()) fonts.set(state.font, fontName.trim());
          fontName = "";
        } else {
          fontName += c;
        }
      } else {
        emit(c);
      }
      i++;
      continue;
    }

    // A control symbol or word.
    const n = src[i + 1];
    if (n === undefined) break;
    if (n === "\\" || n === "{" || n === "}") {
      emit(n);
      i += 2;
      continue;
    }
    if (n === "'") {
      emit(cp1252.decode(new Uint8Array([parseInt(src.slice(i + 2, i + 4), 16) || 0x3f])));
      i += 4;
      continue;
    }
    if (n === "*") {
      state.skip = true;
      i += 2;
      continue;
    }
    if (n === "\n" || n === "\r") {
      emit("\n");
      i += 2;
      continue;
    }
    if (n === "~") {
      emit(" ");
      i += 2;
      continue;
    }
    if (!/[a-z]/i.test(n)) {
      i += 2; // \- \_ \| and the like
      continue;
    }

    const m = /^([a-z]+)(-?\d+)? ?/i.exec(src.slice(i + 1, i + 40))!;
    i += 1 + m[0].length;
    const word = m[1];
    const arg = m[2] === undefined ? undefined : Number(m[2]);

    if (word === "fonttbl") {
      state.fonts = true;
      continue;
    }
    if (DESTINATIONS.has(word)) {
      if (word === "colortbl") state.colors = true;
      else state.skip = true;
      continue;
    }
    switch (word) {
      case "par":
      case "line":
        emit("\n");
        break;
      case "tab":
        emit("\t");
        break;
      case "u":
        if (arg !== undefined) {
          emit(String.fromCharCode(arg < 0 ? arg + 65536 : arg));
          pendingSkip = state.skip ? 0 : state.uc;
        }
        break;
      case "uc":
        state.uc = arg ?? 1;
        break;
      case "red":
        rgb = [arg ?? 0, rgb[1], rgb[2]];
        break;
      case "green":
        rgb = [rgb[0], arg ?? 0, rgb[2]];
        break;
      case "blue":
        rgb = [rgb[0], rgb[1], arg ?? 0];
        break;
      case "fs":
        if (!state.skip && fontSize === undefined && arg) fontSize = arg / 2;
        state.fs = arg;
        break;
      case "cf":
        if (!state.skip && colorIndex === undefined && arg !== undefined) colorIndex = arg;
        state.cf = arg;
        break;
      case "f":
        state.font = arg;
        break;
      // `\b0` and the like switch a style off; a bare word switches it on.
      case "b":
        state.bold = arg !== 0;
        break;
      case "i":
        state.italic = arg !== 0;
        break;
      case "ul":
        state.underline = arg !== 0;
        break;
      case "ulnone":
        state.underline = false;
        break;
      case "strike":
        state.strike = arg !== 0;
        break;
      case "plain":
        Object.assign(state, { bold: false, italic: false, underline: false, strike: false, font: undefined, fs: undefined, cf: undefined });
        break;
      case "pard":
        state.align = undefined;
        break;
      default:
        if (ALIGN.has(word)) state.align = ALIGN.get(word);
    }
  }

  // The text loses its trailing line breaks; the runs lose the same ones.
  const trimmed = text.replace(/\n+$/, "");
  let excess = text.length - trimmed.length;
  for (let k = runs.length - 1; k >= 0 && excess > 0; k--) {
    const tail = /\n*$/.exec(runs[k].text)![0].length;
    const cut = Math.min(tail, excess);
    runs[k].text = runs[k].text.slice(0, runs[k].text.length - cut);
    excess -= cut;
  }
  const kept = runs.filter((r) => r.text.length > 0);
  return {
    text: trimmed,
    fontSize,
    color: colorIndex ? colors[colorIndex] : undefined,
    font: kept.find((r) => r.text.trim())?.font,
    align: align ?? "left",
    runs: kept,
  };
}
