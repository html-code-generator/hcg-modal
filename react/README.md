# hcg-modal for React

A thin React wrapper around the vanilla [hcg-modal](../README.md). It does **not**
reimplement the modal - it reuses the vanilla behavior (backdrop, Esc, focus trap,
body scroll lock, layered stacking, back-button close) and renders your React children
into the modal body through a portal. One source of truth, no duplicated logic.

## Requirements

Load the vanilla files on the page (they define `window.hcgModal` and the styles):

```html
<link rel="stylesheet" href="hcg-modal.css">
<script src="hcg-modal.js"></script>
```

In a bundler you can instead import them for their side effects:

```js
import 'hcg-modal/hcg-modal.css';
import 'hcg-modal/hcg-modal.js';   // sets window.hcgModal
```

## Usage

The component is **controlled** with the `open` prop.

```jsx
import { useState } from 'react';
import HcgModal from './react';

function Example() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)}>Open modal</button>

      <HcgModal open={open} onClose={() => setOpen(false)} title="Edit profile">
        <p>Real React children render here.</p>
        <button onClick={() => setOpen(false)}>Done</button>
      </HcgModal>
    </>
  );
}
```

- `open` (boolean) - open or close the modal.
- `onClose` (function) - called whenever the modal closes (X, Esc, backdrop, back
  button, or a `.close` element). Update your `open` state here.
- `title` (string) - optional header title; updates live while open.
- `children` - rendered into the modal body.

Any other vanilla option is forwarded as a prop:

```jsx
<HcgModal
  open={open}
  onClose={() => setOpen(false)}
  size="large"
  width={600}
  position="top"
  scroll="page"
  closeOnBackdrop={false}
  closeOnBackButton
  className="hcg-modal--anim-pop"
  ariaLabel="Settings"
>
  ...
</HcgModal>
```

`content` and `box` are managed by the wrapper (your `children` are the content), so do
not pass them.

## Notes

- The wrapper reads the forwarded options once when the modal opens; `title` is the
  exception and updates live. To change other options, close and reopen.
- Closing from inside the dialog: a `.close` / `[data-hcg-close]` element still works,
  and so does calling your own handler that flips `open` to `false`.
- In React 18 StrictMode (development), effects run twice, so you may see the modal
  open-close-open once on mount. This does not happen in production builds.
