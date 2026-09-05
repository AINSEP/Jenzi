const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\{\/\*[\s\S]*?\*\/\}/, 't-com'],
  [/^\/\/.*/, 't-com'],
  [/^'(?:[^'\\]|\\.)*'/, 't-str'],
  [/^"(?:[^"\\]|\\.)*"/, 't-str'],
  [/^\b(?:import|from|export|default|function|const|let|var|return|new|if|else|type|interface|class|extends|async|await)\b/, 't-key'],
  [/^\b(?:true|false|null|undefined)\b/, 't-num'],
  [/^\b\d+(?:\.\d+)?\b/, 't-num'],
  [/^<\/?[a-z][A-Za-z0-9-]*/, 't-fn'],
  [/^\b[A-Z][A-Za-z0-9_]*\b/, 't-cmp'],
  [/^\b[a-z_$][A-Za-z0-9_$]*(?=\s*\()/, 't-fn'],
  [/^[{}()[\]<>;,.=:+\-*/!?&|]+/, 't-pun'],
  [/^\s+/, 't-txt'],
  [/^[A-Za-z0-9_$#@-]+/, 't-txt'],
];

export type Token = { cls: string; text: string };

export function tokenize(line: string): Token[] {
  const out: Token[] = [];
  let rest = line;
  let guard = 0;
  while (rest.length > 0 && guard++ < 2000) {
    let matched = false;
    for (const [re, cls] of RULES) {
      const m = re.exec(rest);
      if (m && m[0].length > 0) {
        out.push({ cls, text: m[0] });
        rest = rest.slice(m[0].length);
        matched = true;
        break;
      }
    }
    if (!matched) {
      out.push({ cls: 't-txt', text: rest[0] });
      rest = rest.slice(1);
    }
  }
  return out;
}
