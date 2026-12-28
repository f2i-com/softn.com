/**
 * Runs `task` once the page as it was sent is on the screen.
 *
 * The front page arrives drawn. Its script is there almost as soon as its stylesheet, and taking the page over is the
 * longest thing that script does: started at once, it ran before the browser had shown anything, and a slow phone
 * stayed empty for as long as it took. A frame, and then a task of its own, is the first moment after the picture is up.
 *
 * A page in a tab that is not on the screen is given no frames, and one is late where the machine is busy: then it
 * goes ahead without.
 */
export function afterFirstPaint(task: () => void, longest = 300): void {
  let done = false;
  const go = (): void => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    task();
  };
  const timer = window.setTimeout(go, document.visibilityState === 'hidden' ? 0 : longest);
  window.requestAnimationFrame(() => {
    // Asked for from inside a frame, so it comes after that frame has been drawn.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      go();
    };
    channel.port2.postMessage(null);
  });
}
