import { Project } from './project';

const MAIN = `#import "template.typ": report

#show: report.with(
  title: [Galley sample],
  author: "You",
)

= Introduction
This document lives in your browser's private storage. Open a real folder
with *File → Open folder* to edit files on disk; edits made by other
programs appear here live.

Try the _layout devtools_ in the preview toolbar: page margins, block
outlines, the element inspector and a grid. #lorem(30)

#block(fill: luma(240), inset: 12pt, radius: 4pt)[
  A block with \`inset: 12pt\`. Turn on *Inspect* and hover it to see its
  frame and the estimated inset.
]

== Math
$ sum_(k=1)^n k = (n(n+1)) / 2 $

== A table
#table(
  columns: (1fr, auto, auto),
  inset: 6pt,
  [*Item*], [*Qty*], [*Price*],
  [Apples], [3], [1.20],
  [Pears], [2], [0.90],
)

#columns(2)[
  #lorem(60)
]

See @intro-fig.

#figure(rect(width: 60%, height: 3cm, fill: gradient.linear(..color.map.crest)), caption: [A gradient]) <intro-fig>
`;

const TEMPLATE = `#let report(title: none, author: none, body) = {
  set document(title: title, author: author)
  set page(paper: "a4", margin: (x: 2.2cm, top: 2.5cm, bottom: 2.8cm), numbering: "1")
  set text(font: "Libertinus Serif", size: 11pt, lang: "en")
  set par(justify: true, leading: 0.65em)
  set heading(numbering: "1.1")
  align(center)[
    #text(20pt, weight: "bold", title) \\
    #v(4pt)
    #text(fill: luma(90), author)
  ]
  v(1em)
  body
}
`;

export async function openSampleProject(): Promise<Project> {
	const root = await navigator.storage.getDirectory();
	const dir = await root.getDirectoryHandle('galley-sample', { create: true });
	const p = new Project(dir);
	await p.load();
	if (!p.files.has('/main.typ')) {
		await p.write('/main.typ', MAIN);
		await p.write('/template.typ', TEMPLATE);
	}
	return p;
}
