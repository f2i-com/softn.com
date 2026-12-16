/**
 * Part of the lazy v1 guest. Evaluated inside the worker with the same
 * hooks and VDOM as the rest of the built-in controls.
 */
export const LEGACY_DRAG_SOURCE = String.raw`(function (h, useState, useRef, useEffect, style) {
  function usePointer(move, finish) {
    var active = useRef(null);
    useEffect(function () {
      function track(event) {
        var drag = active.current;
        if (!drag || event.pointerId !== drag.id) return;
        if (event.type === "pointermove") {
          move(drag, event);
        } else {
          active.current = null;
          finish(drag, event.type === "pointercancel");
        }
      }
      window.addEventListener("pointermove", track);
      window.addEventListener("pointerup", track);
      window.addEventListener("pointercancel", track);
      return function () {
        active.current = null;
        window.removeEventListener("pointermove", track);
        window.removeEventListener("pointerup", track);
        window.removeEventListener("pointercancel", track);
      };
    }, []);
    return active;
  }

  function canStart(active, event) {
    return !active.current && event.isPrimary !== false && !(event.button > 0);
  }

  // The host reports both boxes relative to the application. Undo the
  // existing translation to get the tile's resting offset inside its parent.
  function limits(tile, parent, pos) {
    if (!tile || !parent || !parent.width || !parent.height || !tile.width || !tile.height) return null;
    var left = tile.left - parent.left - pos.x;
    var top = tile.top - parent.top - pos.y;
    return {
      minX: 4 - left,
      maxX: Math.max(4, parent.width - tile.width - 4) - left,
      minY: 4 - top,
      maxY: Math.max(4, parent.height - tile.height - 4) - top
    };
  }

  function clamp(x, y, box) {
    if (box) {
      x = Math.max(box.minX, Math.min(box.maxX, x));
      y = Math.max(box.minY, Math.min(box.maxY, y));
    }
    return {x: Math.round(x), y: Math.round(y)};
  }

  function Draggable(props) {
    var position = useState({x: Number(props.initialX) || 0, y: Number(props.initialY) || 0});
    var pos = position[0], setPosition = position[1];
    var current = useRef(pos), element = useRef(null), latest = useRef(props);
    var dragging = useState(false), setDragging = dragging[1];
    latest.current = props;
    function update(next) {
      current.current = next;
      setPosition(next);
    }
    var active = usePointer(function (drag, event) {
      var options = latest.current;
      if (options.disabled) return;
      drag.x = event.clientX || 0;
      drag.y = event.clientY || 0;
      var x = drag.ox + (options.axis === "y" ? 0 : drag.x - drag.sx);
      var y = drag.oy + (options.axis === "x" ? 0 : drag.y - drag.sy);
      var next = clamp(x, y, drag.box);
      update(next);
      if (typeof options.onDrag === "function") options.onDrag({x: next.x, y: next.y});
    }, function () {
      setDragging(false);
      if (typeof latest.current.onDragEnd === "function") latest.current.onDragEnd();
    });
    useEffect(function () {
      var node = element.current;
      var parent = node && node.parentElement;
      if (props.bounds !== "parent" || !parent || typeof ResizeObserver !== "function") return;
      var size;
      var observer = new ResizeObserver(function () {
        var tile = node.getBoundingClientRect(), board = parent.getBoundingClientRect();
        // A worker can receive a measured box one frame behind the pointer.
        // Translation and scrolling alone must never rebase a live drag.
        if (size && tile.width === size.w && tile.height === size.h &&
            board.width === size.pw && board.height === size.ph) return;
        size = {w: tile.width, h: tile.height, pw: board.width, ph: board.height};
        var before = current.current;
        var box = limits(tile, board, before);
        if (!box) return;
        var after = clamp(before.x, before.y, box);
        if (before.x !== after.x || before.y !== after.y) update(after);
        var drag = active.current;
        if (drag) {
          drag.box = box;
          drag.ox = after.x;
          drag.oy = after.y;
          drag.sx = drag.x;
          drag.sy = drag.y;
        }
      });
      observer.observe(parent);
      observer.observe(node);
      return function () { observer.disconnect(); };
    }, [props.bounds]);
    return h("div", {
      ref: element, className: "softn-draggable " + (props.disabled ? "" : "softn-drag-surface ") + (props.className || ""),
      "data-softn-draggable": "true", "data-dragging": dragging[0] ? "true" : "false",
      style: style(props.style, {
        cursor: props.disabled ? "default" : dragging[0] ? "grabbing" : "grab",
        userSelect: "none", touchAction: props.disabled ? "auto" : "none",
        transform: "translate3d(" + pos.x + "px, " + pos.y + "px, 0)", zIndex: dragging[0] ? 20 : undefined
      }),
      onPointerdown: function (event) {
        if (props.disabled || !canStart(active, event)) return;
        var start = current.current;
        active.current = {
          id: event.pointerId, sx: event.clientX || 0, sy: event.clientY || 0,
          x: event.clientX || 0, y: event.clientY || 0, ox: start.x, oy: start.y,
          box: props.bounds === "parent" ? limits(event.dragRect, event.parentRect, start) : null
        };
        setDragging(true);
        if (typeof props.onDragStart === "function") props.onDragStart({x: start.x, y: start.y});
      }
    }, props.children);
  }

  function SortableList(props) {
    var items = Array.isArray(props.items) ? props.items : [];
    var state = useState(null), preview = state[0], show = state[1];
    var latest = useRef(null);
    latest.current = {items: items, onReorder: props.onReorder};
    function reorder(from, to) {
      var list = latest.current.items;
      if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
      var next = list.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      if (typeof latest.current.onReorder === "function") latest.current.onReorder(next);
    }
    var active = usePointer(function (drag, event) {
      var dy = (event.clientY || 0) - drag.start;
      var index = drag.from + Math.round(dy / drag.stride);
      drag.to = Math.max(0, Math.min(latest.current.items.length - 1, index));
      show({from: drag.from, to: drag.to, dy: dy});
    }, function (drag, cancelled) {
      show(null);
      if (!cancelled) reorder(drag.from, drag.to);
    });
    return h("div", {className: "softn-sortable " + (props.className || ""), style: props.style},
      items.map(function (item, index) {
        var object = item && typeof item === "object";
        var key = String(object && props.renderKey ? item[props.renderKey] ?? index : index);
        var label = String(object ? item[props.primary || "title"] ?? item.name ?? item.label ?? key : item);
        var secondary = object && props.secondary ? String(item[props.secondary] ?? "") : "";
        var moving = preview && preview.from === index;
        var target = preview && preview.to === index && !moving;
        function arrow(step) {
          return h("button", {
            type: "button", className: "softn-btn softn-btn--xs",
            "aria-label": "Move " + label + (step < 0 ? " up" : " down"),
            disabled: index + step < 0 || index + step >= items.length,
            onClick: function () { reorder(index, index + step); }
          }, step < 0 ? "\u2191" : "\u2193");
        }
        return h("div", {
          key: key, className: "softn-sortable-item", "data-softn-sortable-item": "true",
          "data-dragging": moving ? "true" : "false", "data-drop-target": target ? "true" : "false",
          style: moving ? {transform: "translate3d(0, " + Math.round(preview.dy) + "px, 0)", zIndex: 10, position: "relative"} : undefined
        },
        h("div", {style: {display: "flex", alignItems: "center", gap: "0.55rem", minWidth: 0}},
          h("span", {
            className: "softn-drag-handle softn-drag-surface", "data-softn-sortable-handle": "true", title: "Drag to reorder",
            onPointerdown: function (event) {
              if (!canStart(active, event)) return;
              active.current = {
                id: event.pointerId, from: index, to: index, start: event.clientY || 0,
                stride: event.itemStride > 0 ? event.itemStride : event.itemHeight || 52
              };
              show({from: index, to: index, dy: 0});
            }
          }, "\u22EE\u22EE"),
          h("div", {style: {minWidth: 0, overflowWrap: "anywhere"}},
            h("div", {style: {fontWeight: 600, fontSize: "0.88rem"}}, label),
            secondary ? h("div", {style: {fontSize: "0.75rem", opacity: 0.7}}, secondary) : null)),
        h("div", {style: {display: "flex", gap: "0.3rem", flexShrink: 0}}, arrow(-1), arrow(1)));
      }));
  }

  return {Draggable: Draggable, SortableList: SortableList};
})`;
