/** Words over the picture. Elements are kept, and only what changes is sent to the page. */
export function makePage(id, face, act) {
  for (const old of ['score', 'restart', 'message']) {
    const node = document.getElementById(old)
    if (node) node.style.display = 'none'
  }
  const root = document.createElement('div')
  root.id = id
  root.style.cssText = face + 'position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:2;'
  document.body.appendChild(root)
  const kept = new Map()
  let turn = 0
  /** One element. With an `action` it is a button, and `act` hears of it. */
  function el(parent, name, css, text, action) {
    let k = kept.get(name)
    if (!k) {
      const node = document.createElement(action ? 'button' : 'div')
      node.id = id + '-' + name
      k = { node, css: '', text: undefined, parent: undefined }
      kept.set(name, k)
      if (action) {
        node.type = 'button'
        node.addEventListener('click', (event) => {
          event.stopPropagation()
          act(k.action)
        })
      }
    }
    k.action = action
    k.turn = turn
    if (k.parent !== parent) {
      parent.appendChild(k.node)
      k.parent = parent
    }
    if (action) css = 'position:static;pointer-events:auto;cursor:pointer;border:0;margin:0;font:inherit;letter-spacing:inherit;text-align:left;' + css
    if (k.css !== css) k.node.style.cssText = k.css = css
    if (text !== undefined && k.text !== text) k.node.textContent = k.text = text
    return k.node
  }
  const vector = (name) => document.createElementNS('http://www.w3.org/2000/svg', name)
  /** A drawing. Each line is `[path, stroke, width, fill]`, in a box of `wide` by `high`. */
  function draw(parent, name, css, wide, high, lines) {
    let k = kept.get(name)
    if (!k) {
      const node = vector('svg')
      node.setAttribute('viewBox', '0 0 ' + wide + ' ' + high)
      node.setAttribute('aria-hidden', 'true')
      k = { node, css: '', parent: undefined, lines: [] }
      kept.set(name, k)
    }
    k.turn = turn
    if (k.parent !== parent) {
      parent.appendChild(k.node)
      k.parent = parent
    }
    if (k.css !== css) k.node.setAttribute('style', (k.css = css))
    lines.forEach((line, i) => {
      const text = line.join('|')
      let l = k.lines[i]
      if (!l) {
        l = k.lines[i] = { node: vector('path') }
        k.node.appendChild(l.node)
      }
      if (l.text === text) return
      l.text = text
      const [path, stroke = 'none', width = 2, fill = 'none'] = line
      for (const [key, value] of [['d', path], ['stroke', stroke], ['stroke-width', width], ['fill', fill], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) l.node.setAttribute(key, String(value))
    })
    while (k.lines.length > lines.length) k.lines.pop().node.remove()
    return k.node
  }
  return {
    root,
    el,
    draw,
    /** Write a whole page. What `draw` leaves out is taken away. */
    show(draw) {
      turn++
      draw(root)
      for (const [name, k] of kept)
        if (k.turn !== turn) {
          k.node.remove()
          kept.delete(name)
        }
    },
    get narrow() {
      return window.innerWidth < 620
    },
    get low() {
      return window.innerHeight < 460
    },
    /** A colour over everything, for a cut between two scenes. */
    veil(amount, colour) {
      if (!this.cover) {
        this.cover = document.createElement('div')
        document.body.appendChild(this.cover)
      }
      const css = 'position:absolute;inset:0;pointer-events:none;z-index:1;background:' + colour + ';opacity:' + amount.toFixed(2) + ';' + (amount < 0.01 ? 'display:none;' : '')
      if (this.veiled !== css) this.cover.style.cssText = this.veiled = css
    },
  }
}
