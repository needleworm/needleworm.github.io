'use strict';

// Exercise request/append lifecycle without a network, browser or dependencies.
// Real page markup and controls are additionally checked in the mobile browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'continuous-scroll.js'), 'utf8');
const homeSource = fs.readFileSync(path.join(__dirname, '..', 'home-scroll.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');

function surface() {
    const handlers = new Map();
    return {
        addEventListener(type, fn) { handlers.set(type, [...(handlers.get(type) || []), fn]); },
        emit(type, event = {}) { for (const fn of handlers.get(type) || []) fn(event); },
        dispatchEvent(event) { for (const fn of handlers.get(event.type) || []) fn(event); return true; },
    };
}
function element() {
    const classes = new Set();
    return Object.assign(surface(), {
        children: [], dataset: {}, hidden: false, textContent: '',
        classList: {
            contains: name => classes.has(name),
            toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
        },
        append(child) { this.children.push(child); },
        setAttribute(name, value) { this[name] = value; },
        getAttribute(name) { return this[name] ?? null; },
        querySelector: () => null, querySelectorAll: () => [],
        matches: () => false,
    });
}
function fixture({ mobile = true, home = false, locale = null, messages = {}, preview = false } = {}) {
    const raf = [], timers = new Map(), requests = [], enhanced = [];
    const body = element(), main = element(), panel = element(), label = element(), description = element(), hint = element(), link = element();
    const directory = element(), menu = element();
    const grid = element();
    grid.columns = '120px 120px';
    grid.children = Array.from({ length: 10 }, () => {
        const card = element();
        card.matches = () => true;
        card.focus = () => {};
        card.scrollIntoView = () => {};
        return card;
    });
    grid.after = button => { grid.more = button; };
    body.dataset.page = home ? 'home' : 'books';
    if (locale) body.dataset.locale = locale;
    const prefix = locale && locale !== 'ko' ? '/' + locale : '';
    main.append(element());
    main.append = child => { main.children.push(child); panel.top += 6000; };
    panel.before = main.append;
    main.querySelector = selector => selector === '.home-directory' ? directory
        : main.children.find(child => child.dataset.page === selector.split('"')[1]);
    main.querySelectorAll = () => preview ? [grid] : [];
    panel.top = 10000;
    panel.getBoundingClientRect = () => ({ top: panel.top });
    panel.querySelector = selector => selector === '.mobile-next-hint' ? hint : description;
    link.href = 'https://example.test' + (home ? prefix + '/books/' : '/media/');
    link.closest = () => panel;
    panel.classList.add = name => panel.classList.toggle(name, true);
    link.querySelector = () => label;
    label.textContent = 'Media';
    const document = Object.assign(surface(), {
        body, visibilityState: 'visible',
        baseURI: 'https://example.test' + prefix + '/', documentElement: { lang: locale || 'ko' },
        getElementById: id => ({ 'main-content': main, 'home-next-link': link, 'nav-links': menu,
            'site-i18n': { textContent: JSON.stringify(messages) } })[id] || null,
        querySelector: selector => selector === '.navbar' ? menu : null,
        createElement: element, importNode: () => element(),
    });
    const media = { matches: mobile };
    const fetch = (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }));
    const observer = { observe() {}, disconnect() { this.disconnected = true; } };
    function IntersectionObserver(callback) { observer.fire = callback; return observer; }
    function DOMParser() {
        this.parseFromString = html => {
            const data = JSON.parse(html);
            const next = data.next ? element() : null;
            if (next) { next.href = data.next; next.querySelector = () => ({ textContent: data.next }); }
            return {
                body: { dataset: { page: data.key, locale: data.locale || locale || 'ko' } },
                getElementById: id => id === 'main-content' ? (data.invalid ? null : { children: [element()] }) : next,
            };
        };
    }
    const window = Object.assign(surface(), {
        location: { href: 'https://example.test' + prefix + (home ? '/' : '/books/'), origin: 'https://example.test' },
        innerHeight: 844, fetch, DOMParser, IntersectionObserver,
        requestAnimationFrame(fn) { raf.push(fn); },
    });
    let timerId = 0;
    const context = vm.createContext({
        window, document, URL, fetch, DOMParser, IntersectionObserver, AbortController,
        getComputedStyle: list => ({ gridTemplateColumns: list.columns }),
        CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
        setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
        clearTimeout(id) { timers.delete(id); },
        link, panel, mobile: media, enhance: section => enhanced.push(section),
    });
    if (locale || home) vm.runInContext(runtime, context);
    vm.runInContext(home ? homeSource : source, context);
    const controller = home
        ? vm.runInContext('enhanceStreamSection = enhance; setupHomeScroll()', context)
        : vm.runInContext('setupMobileContinuousScroll({link, panel, mobile, enhance})', context);
    async function flush() {
        for (let i = 0; i < 12; i++) { while (raf.length) raf.shift()(); await Promise.resolve(); }
    }
    async function near() { panel.top = 1800; window.emit('scroll'); await flush(); }
    async function respond(data = { key: 'media', next: '/news/' }, response = {}) {
        requests.at(-1).resolve({ ok: true, redirected: false, text: async () => JSON.stringify(data), ...response });
        await flush();
    }
    return { body, main, panel, link, hint, media, window, document, directory, menu, grid, requests, enhanced, observer, timers, controller, flush, near, respond };
}

const tests = [];
const test = (name, run) => tests.push([name, run]);
test('home previews keep three rows at every width and expand the entire filtered list', async () => {
    const f = fixture({ home: true, preview: true });
    const visible = () => f.grid.children.filter(card => !card.hidden && !card.classList.contains('home-list-folded')).length;
    assert.equal(visible(), 6);
    assert.equal(f.grid.more.textContent, '더 보기');
    f.grid.columns = '220px';
    f.window.emit('resize');
    assert.equal(visible(), 3);
    f.grid.more.emit('click');
    assert.equal(visible(), 10);
    assert.equal(f.grid.more.hidden, true);
    f.grid.children[0].hidden = true;
    f.document.emit('site:list-filtered', { detail: { list: f.grid } });
    assert.equal(visible(), 3);
    assert.equal(f.grid.more.hidden, false);
});
test('localized home appends the same language and preserves its address', async () => {
    const f = fixture({ home: true, locale: 'en', messages: { streamLoading: 'Loading {label}…' } });
    await f.near();
    assert.equal(f.requests[0].url, 'https://example.test/en/books/');
    assert.equal(f.hint.textContent, 'Loading Media…');
    await f.respond({ key: 'books', next: '/lectures/' });
    assert.equal(f.main.children.length, 2);
    assert.equal(f.link.href, 'https://example.test/en/lectures/');
    assert.equal(f.window.location.href, 'https://example.test/en/');
});
test('a fetched page in another language is rejected without appending', async () => {
    const f = fixture({ locale: 'ar', messages: { streamError: 'تعذر تحميل المحتوى.' } });
    await f.near();
    assert.equal(f.requests[0].url, 'https://example.test/ar/media/');
    await f.respond({ key: 'media', locale: 'ko', next: '/news/' });
    assert.equal(f.main.children.length, 1);
    assert.equal(f.hint.textContent, 'تعذر تحميل المحتوى.');
    assert.equal(f.body.classList.contains('stream-pending'), false);
});
test('next-section links cannot silently switch the active language', async () => {
    const f = fixture({ locale: 'bn' });
    await f.near();
    await f.respond({ key: 'media', next: '/en/news/' });
    assert.equal(f.link.href, 'https://example.test/bn/news/');
});
test('desktop and distant mobile content do not fetch eagerly', async () => {
    const desktop = fixture({ mobile: false }); await desktop.near();
    assert.equal(desktop.requests.length, 0);
    assert.equal(desktop.body.classList.contains('stream-pending'), false);
    const phone = fixture(); await phone.flush();
    assert.equal(phone.requests.length, 0);
    await phone.near();
    assert.equal(phone.requests.length, 1);
});
test('repeated scroll events coalesce; append once without changing the address', async () => {
    const f = fixture(); await f.near();
    for (let i = 0; i < 10; i++) { f.observer.fire(); f.window.emit('scroll'); }
    await f.flush();
    assert.equal(f.requests.length, 1);
    await f.respond();
    assert.equal(f.main.children.length, 2);
    assert.equal(f.enhanced.length, 1);
    assert.equal(f.link.href, 'https://example.test/news/');
    assert.equal(f.window.location.href, 'https://example.test/books/');
    assert.equal(f.requests.length, 1, 'do not download all remaining pages at once');
});

test('new sections notify navigation after controls have been enhanced', async () => {
    const f = fixture();
    const announced = [];
    f.document.addEventListener('site:section-added', event => {
        assert.ok(f.enhanced.includes(event.detail.section), 'enhance controls before announcing the section');
        assert.ok(f.main.children.includes(event.detail.section), 'announce only attached content');
        announced.push(event.detail.section);
    });
    await f.near();
    await f.respond();
    assert.equal(announced.length, 1);
    assert.equal(announced[0].dataset.page, 'media');
});

test('a collapsed or expanded list rechecks the next section without requiring a new scroll', async () => {
    const f = fixture();
    await f.flush();
    assert.equal(f.requests.length, 0);
    f.panel.top = 1800;
    f.document.dispatchEvent({ type: 'site:content-resized' });
    await f.flush();
    assert.equal(f.requests.length, 1);
    f.document.dispatchEvent({ type: 'site:content-resized' });
    await f.flush();
    assert.equal(f.requests.length, 1, 'do not duplicate the pending request');
});
test('desktop home streams Books and Lectures after Media and reveals Explore at the end', async () => {
    const f = fixture({ home: true, mobile: false });
    assert.equal(f.directory.hidden, true);
    await f.near(); await f.respond({ key: 'books', next: '/lectures/' });
    await f.near(); await f.respond({ key: 'lectures', next: '/courses/online/' });
    assert.deepEqual(f.requests.map(r => r.url), ['https://example.test/books/', 'https://example.test/lectures/']);
    assert.equal(f.link.href, 'https://example.test/courses/online/');
    assert.equal(f.window.location.href, 'https://example.test/');
    assert.equal(f.directory.hidden, true);
    await f.near(); await f.respond({ key: 'contact' });
    assert.equal(f.directory.hidden, false);
});
test('home menu shares a pending section request and scrolls without changing the URL', async () => {
    const f = fixture({ home: true, mobile: false });
    const target = { dataset: { navPage: 'books' }, href: 'https://example.test/books/' };
    let prevented = false;
    f.document.addEventListener('site:section-added', ({ detail: { section } }) => {
        section.focus = () => {};
        section.scrollIntoView = () => { section.didScroll = true; };
    });
    await f.near();
    f.menu.emit('click', { target: { closest: () => target }, button: 0, stopPropagation() {},
        preventDefault() { prevented = true; } });
    await f.respond({ key: 'books', next: '/lectures/' });
    assert.equal(prevented, true);
    assert.equal(f.requests.length, 1);
    assert.equal(f.main.children[1].didScroll, true);
    assert.equal(f.window.location.href, 'https://example.test/');
});
test('last section ends the stream and reveals the sole existing footer', async () => {
    const f = fixture(); await f.near(); await f.respond({ key: 'contact' });
    assert.equal(f.main.children.length, 2);
    assert.equal(f.panel.hidden, true);
    assert.equal(f.body.classList.contains('stream-pending'), false);
    assert.equal(f.observer.disconnected, true);
    await f.near(); assert.equal(f.requests.length, 1);
});
test('HTTP error, redirect, malformed and empty pages preserve the content and offer retry', async () => {
    for (const kind of ['http', 'redirect', 'json', 'empty']) {
        const f = fixture(); await f.near();
        await f.respond({ key: 'media', invalid: kind === 'empty' }, {
            ok: kind !== 'http', redirected: kind === 'redirect',
            ...(kind === 'json' ? { text: async () => 'broken' } : {}),
        });
        assert.equal(f.main.children.length, 1);
        assert.equal(f.panel.classList.contains('is-stream-error'), true);
        assert.equal(f.body.classList.contains('stream-pending'), false);
        await f.near(); assert.equal(f.requests.length, 1, 'no automatic retry loop');
        f.panel.children[0].emit('click'); await f.flush();
        await f.respond(); assert.equal(f.main.children.length, 2);
    }
});
test('stale in-flight mobile response cannot append after switching to desktop', async () => {
    const f = fixture(); await f.near();
    f.media.matches = false; f.controller.refresh();
    assert.equal(f.requests[0].options.signal.aborted, true);
    await f.respond(); assert.equal(f.main.children.length, 1);
    f.media.matches = true; f.controller.refresh(); await f.flush();
    assert.equal(f.requests.length, 2);
    await f.respond(); assert.equal(f.main.children.length, 2);
});
test('a loaded stream survives rotation without dropping content or fetching duplicates', async () => {
    const f = fixture(); await f.near(); await f.respond();
    f.media.matches = false; f.controller.refresh(); await f.flush();
    assert.equal(f.controller.isEnabled(), true);
    assert.equal(f.main.children.length, 2);
    await f.near(); await f.respond({ key: 'news', next: '/media/' });
    await f.near();
    assert.equal(f.requests.length, 2, 'a cycle must not append the same page twice');
    assert.equal(f.panel.classList.contains('is-stream-error'), true);
});
test('off-origin pages are not fetched, and hidden pages wait until visible', async () => {
    const f = fixture(); f.link.href = 'https://other.test/news/'; await f.near();
    assert.equal(f.requests.length, 0);
    const g = fixture(); g.document.visibilityState = 'hidden'; await g.near();
    assert.equal(g.requests.length, 0);
    g.document.visibilityState = 'visible'; g.document.emit('visibilitychange'); await g.flush();
    assert.equal(g.requests.length, 1);
});
test('network failure can recover online; timeout aborts without removing earlier content', async () => {
    const f = fixture(); await f.near();
    f.requests[0].reject(new Error('offline')); await f.flush();
    f.window.emit('online'); await f.flush(); assert.equal(f.requests.length, 2);
    for (const timeout of f.timers.values()) timeout();
    assert.equal(f.requests[1].options.signal.aborted, true);
    f.requests[1].reject(new Error('timeout')); await f.flush();
    assert.equal(f.main.children.length, 1);
    assert.equal(f.panel.classList.contains('is-stream-error'), true);
});

(async () => {
    for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
    console.log(`\n${tests.length} continuous scroll checks passed.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
