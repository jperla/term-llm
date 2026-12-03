// Unlike staging live players in a detached fragment, a connected move keeps
// native playback, focus and the decoder alive across a Markdown handoff.
export function moveNode(parent: Element, node: ChildNode, before: ChildNode | null = null): void {
  if (parent.moveBefore && node.isConnected && parent.isConnected) parent.moveBefore(node, before);
  else parent.insertBefore(node, before);
}

// Parsing candidate markup in the template document keeps its media inert until
// publication. In particular a discarded candidate must not start another load.
const inertDocument = document.createElement('template').content.ownerDocument;
export function preparedHTML(html: string): HTMLElement {
  const prepared = inertDocument.createElement('div');
  prepared.innerHTML = html;
  return prepared;
}

export function publishMarkdown(
  previous: HTMLElement,
  prepared: HTMLElement,
  keepAudio = false,
  appendTo?: HTMLElement,
): void {
  const selector =
    '[data-frame-markup-reference] > video' + (keepAudio ? ',.audio-media-card > audio' : '');
  const existing = [...previous.querySelectorAll<HTMLMediaElement>(selector)];
  const matches = new Map<Node, Element>();
  const paths = new Set<Node>();
  function markPath(node: Element | null) {
    while (node && !paths.has(node)) {
      paths.add(node);
      node = node.parentElement;
    }
  }
  for (const next of prepared.querySelectorAll<HTMLMediaElement>(selector)) {
    const card = next.parentElement!;
    const key = (player: HTMLMediaElement) =>
      player.parentElement!.dataset.frameMarkupReference || player.getAttribute('src');
    const index = existing.findIndex((player) => key(player) === key(next));

    if (index < 0) continue;
    const [player] = existing.splice(index, 1);
    if (
      player.getAttribute('src') !== next.getAttribute('src') ||
      player.ariaLabel !== next.ariaLabel
    )
      continue;
    if (card.dataset.frameMarkupReference) {
      // Only compare the generated download. A live pencil/editor or native
      // player state is not a change to the resolved artifact.
      const actions = player.nextElementSibling!;
      const updated = next.nextElementSibling!;
      if (!actions.lastElementChild!.isEqualNode(updated.lastElementChild))
        actions.replaceWith(updated);
    }
    matches.set(card, player.parentElement!);
    markPath(card);
    markPath(player.parentElement);
  }
  if (!matches.size) {
    if (appendTo) appendTo.append(prepared);
    else previous.replaceChildren(...prepared.childNodes);
    return;
  }
  // Patch only media-bearing paths. In a growing paragraph the live card and
  // its ancestors stay stationary. For a structural change, connect the new
  // parent before moving the live card; prune obsolete branches afterwards.
  const removed: ChildNode[] = [];
  function patch(parent: Element, children: ChildNode[]) {
    let cursor = parent.firstChild;
    for (const child of children) {
      const match = matches.get(child);
      const branch = !match && paths.has(child);
      const node =
        match ||
        (branch
          ? cursor?.cloneNode().isEqualNode(child.cloneNode())
            ? cursor
            : (child.cloneNode() as Element)
          : child);
      if (cursor === node) cursor = cursor.nextSibling;
      else {
        moveNode(parent, node, cursor);
        if (cursor && !paths.has(cursor)) {
          const stale = cursor;
          cursor = cursor.nextSibling;
          stale.remove();
        }
      }
      if (branch) patch(node as Element, [...child.childNodes]);
    }
    while (cursor) {
      removed.push(cursor);
      cursor = cursor.nextSibling;
    }
  }
  const children = [...prepared.childNodes];
  if (appendTo) {
    prepared.replaceChildren();
    appendTo.append(prepared);
  }
  patch(appendTo ? prepared : previous, children);
  const retained = new Set<Node>(matches.values());
  for (const node of removed) if (!retained.has(node)) node.remove();
}
