// banmen.ts が text の import で読む notice.generated.md の型。Bun の単体バイナリだけが中身を持つ
declare module '*.generated.md' {
  const text: string;
  export default text;
}
