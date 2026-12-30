// @vitest-environment happy-dom
import { expect, it } from 'vitest';
it('has a dom', () => { document.body.innerHTML = '<p class="a">hi</p>'; expect(document.querySelector('.a')!.textContent).toBe('hi'); expect(document.body).toMatchInlineSnapshot(`
  <body>
    <p
      class="a"
    >
      hi
    </p>
  </body>
`); });
