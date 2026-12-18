// Typst code injected into the main file when layout devtools are enabled.
// It is placed on the *first line* so that line numbers stay intact; columns on
// line 0 get shifted, which we correct when mapping diagnostics back.

export const DEVTOOLS_MODULE = '/__typst_local_devtools__.typ';

export function devtoolsModule(outlines: boolean): string {
	return `
#let __dt_abs(v, base) = {
  if v == auto or v == none { none }
  else if type(v) == length { v.to-absolute().pt() }
  else if type(v) == ratio { (v * base).pt() }
  else if type(v) == relative { (v.ratio * base + v.length.to-absolute()).pt() }
  else if type(v) == int or type(v) == float { v }
  else { none }
}

#let __dt_margin(m, w, h, pg) = {
  let base-auto = if w != auto and h != auto { 2.5 / 21 * calc.min(w, h) } else { 2.5cm }
  let a = __dt_abs(base-auto, 0pt)
  let res = (left: a, top: a, right: a, bottom: a)
  if m == auto { return res }
  if type(m) != dictionary {
    let v = __dt_abs(m, w)
    return (left: v, top: __dt_abs(m, h), right: v, bottom: __dt_abs(m, h))
  }
  let get(k, base) = if k in m and m.at(k) != auto { __dt_abs(m.at(k), base) } else { none }
  let rest = get("rest", w)
  if rest != none { res = (left: rest, top: rest, right: rest, bottom: rest) }
  let x = get("x", w); let y = get("y", h)
  if x != none { res.left = x; res.right = x }
  if y != none { res.top = y; res.bottom = y }
  let odd = calc.odd(pg)
  let inside = get("inside", w); let outside = get("outside", w)
  if inside != none { if odd { res.left = inside } else { res.right = inside } }
  if outside != none { if odd { res.right = outside } else { res.left = outside } }
  for k in ("left", "top", "right", "bottom") {
    let v = get(k, if k == "left" or k == "right" { w } else { h })
    if v != none { res.insert(k, v) }
  }
  res
}

#let __dt_show(body) = {
  set page(foreground: context {
    let pg = here().page()
    let w = page.width
    let h = page.height
    let wa = if w == auto { 0pt } else { w }
    let ha = if h == auto { 0pt } else { h }
    [#metadata((
      page: pg,
      width: if w == auto { none } else { w.to-absolute().pt() },
      height: if h == auto { none } else { h.to-absolute().pt() },
      margin: __dt_margin(page.margin, if w == auto { auto } else { w }, if h == auto { auto } else { h }, pg),
      columns: page.columns,
      gutter: __dt_abs(columns.gutter, wa),
    ))<__typst_local_page>]
  })
  ${
		outlines
			? `show block: set block(stroke: (paint: rgb(14, 165, 233, 70%), thickness: 0.4pt, dash: "dashed"), fill: rgb(34, 197, 94, 7%))
  show box: set box(stroke: (paint: rgb(168, 85, 247, 70%), thickness: 0.4pt, dash: "dotted"))
  show grid.cell: set grid.cell(stroke: (paint: rgb(249, 115, 22, 60%), thickness: 0.3pt, dash: "dotted"))
  show table.cell: set table.cell(fill: rgb(249, 115, 22, 6%))`
			: ''
	}
  body
}
`;
}

export const DEVTOOLS_PREFIX = `#import "${DEVTOOLS_MODULE}": __dt_show; #show: __dt_show; `;
