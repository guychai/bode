/** @jest-environment jsdom */
test('dom', () => { document.body.innerHTML = '<p class="a">hi</p>'; expect(document.querySelector('.a').textContent).toBe('hi'); expect(window.location.href).toBe('http://localhost/'); });
