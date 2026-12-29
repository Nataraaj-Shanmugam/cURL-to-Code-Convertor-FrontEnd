/**
 * Java for the syntax highlighter: prism-react-renderer's bundle has no Java grammar, so Java code was one colour
 * while TypeScript and Python had theirs. Covers what the generators write; token names are the ones codeTheme.ts
 * has colours for.
 */
import { Prism } from "prism-react-renderer";

type Grammar = Record<string, unknown>;
const languages = Prism.languages as unknown as Record<string, Grammar> & {
  extend: (base: string, extra: Grammar) => Grammar;
  insertBefore: (inside: string, before: string, insert: Grammar) => void;
};

if (!languages.java) {
  const type = /\b[A-Z]\w*\b/;
  languages.java = languages.extend("clike", {
    // Char and string literals end on their line; a text block does not.
    string: { pattern: /"""[\s\S]*?"""|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/, greedy: true },
    "class-name": { pattern: type },
    keyword:
      /\b(?:abstract|assert|boolean|break|byte|case|catch|char|class|const|continue|default|do|double|else|enum|extends|final|finally|float|for|goto|if|implements|import|instanceof|int|interface|long|native|new|null|package|private|protected|public|record|return|short|static|strictfp|super|switch|synchronized|this|throw|throws|transient|try|var|void|volatile|while|yield)\b/,
    number: /\b0[xX][\da-fA-F_]+[lL]?\b|\b\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[dDfFlL]?\b/,
    operator: /->|::|[<>]=?|[!=]=?|--?|\+\+?|&&?|\|\|?|[?*/^%~:]/,
  });
  languages.insertBefore("java", "class-name", {
    annotation: { pattern: /@\w+(?:\.\w+)*/ },
    // The path of an import or a package: java.util.List.
    namespace: {
      pattern: /(\b(?:import(?:\s+static)?|package)\s+)[a-z]\w*(?:\.[a-z]\w*)*(?=[.;])/,
      lookbehind: true,
    },
    constant: { pattern: /\b[A-Z][A-Z\d]*_[A-Z\d_]*\b/ },
  });
}
