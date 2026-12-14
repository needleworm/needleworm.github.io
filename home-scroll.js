// Continue through the site's static sections without leaving the home page.
document.addEventListener('DOMContentLoaded', setupHomeScroll);

function setupHomeScroll() {
    const main = document.getElementById('main-content');
    const link = document.getElementById('home-next-link');
    if (!main || !link) return;

    const panel = link.closest('.mobile-next-page');
    const directory = main.querySelector('.home-directory');
    const hint = panel.querySelector('.mobile-next-hint');
    const label = link.querySelector('.next-page-label');
    const description = panel.querySelector('.mobile-next-description');
    const visited = new Set([siteLocalePath('/'), siteLocalePath('/media/')]);
    const previews = new Map();
    const moreLabel = {
        ko: '더 보기', en: 'Show more', zh: '查看更多', hi: 'और देखें', es: 'Ver más',
        ar: 'عرض المزيد', fr: 'Voir plus', bn: 'আরও দেখুন', pt: 'Ver mais',
        id: 'Lihat lainnya', ur: 'مزید دیکھیں', ru: 'Показать ещё', de: 'Mehr anzeigen', ja: 'もっと見る',
        pcm: 'See more', arz: 'شوف أكتر', mr: 'आणखी पहा', vi: 'Xem thêm', te: 'మరిన్ని చూడండి', sw: 'Ona zaidi',
    }[siteLocale()];
    let failed = false;
    let finished = false;
    let scheduled = false;
    let requestInFlight;
    let navigation = 0;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'stream-retry';
    retry.textContent = siteText('streamRetry', '다시 불러오기');
    retry.hidden = true;
    panel.append(retry);
    hint.setAttribute('role', 'status');
    hint.setAttribute('aria-live', 'polite');

    panel.classList.add('is-stream');
    function render(loading = false) {
        document.body.classList.toggle('home-stream-pending', !finished && !failed);
        panel.classList.toggle('is-stream-loading', loading);
        panel.classList.toggle('is-stream-error', failed);
        panel.hidden = finished;
        retry.hidden = !failed;
        directory.hidden = !finished && !failed;
        hint.textContent = failed
            ? siteText('streamError', '다음 내용을 불러오지 못했습니다. 다시 시도하거나 위 링크로 이동해 주세요.')
            : loading ? siteText('streamLoading', '{label} 내용을 이어 불러오는 중입니다.', { label: label.textContent }) : '';
    }

    function check() {
        scheduled = false;
        if (finished || failed || requestInFlight || document.visibilityState !== 'visible') return;
        if (document.getElementById('nav-links')?.classList.contains('active')) return;
        // Fetch before the current content ends; keep ordinary native scrolling.
        if (panel.getBoundingClientRect().top <= window.innerHeight + 1800) advance();
    }

    function scheduleCheck() {
        if (scheduled) return;
        scheduled = true;
        window.requestAnimationFrame(check);
    }

    function renderPreview({ list, items, button, expanded }) {
        const columns = list.matches('tbody') ? 1 : Math.max(1,
            getComputedStyle(list).gridTemplateColumns.split(/\s+/).length);
        const available = items.filter(item => !item.hidden);
        const folded = new Set(expanded ? [] : available.slice(3 * columns));
        items.forEach(item => item.classList.toggle('home-list-folded', folded.has(item)));
        button.hidden = folded.size === 0;
    }

    function setupPreviews(scope) {
        scope.querySelectorAll('.bookContainer, .websitesContainer, .lecturesContainer, .codesContainer, .projectContainer, .donation-table tbody').forEach(list => {
            const table = list.matches('tbody');
            const items = Array.from(list.children).filter(item => item.matches(table ? 'tr'
                : '.singleBookContainer, .singleLectureContainer, .singleProjectContainer'));
            if (items.length <= 3) return;
            if (!list.id) list.id = `home-list-${previews.size + 1}`;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'home-list-more';
            button.textContent = moreLabel;
            button.setAttribute('aria-controls', list.id);
            const preview = { list, items, button, expanded: false };
            previews.set(list, preview);
            renderPreview(preview);
            (table ? list.closest('.donation-table-wrap') : list).after(button);
            button.addEventListener('click', () => {
                const first = items.find(item => item.classList.contains('home-list-folded'));
                preview.expanded = true;
                renderPreview(preview);
                if (first) {
                    const focus = first.querySelector('h3, h4, h5, th') || first;
                    focus.setAttribute('tabindex', '-1');
                    focus.focus({ preventScroll: true });
                    first.scrollIntoView({ block: 'nearest' });
                }
                document.dispatchEvent(new CustomEvent('site:content-resized'));
            });
        });
    }

    function prepareSection(page, destination) {
        const source = page.getElementById('main-content');
        const key = page.body.dataset.page;
        const receivedLocale = (page.body.dataset.locale || page.documentElement?.lang || 'ko').toLowerCase().split('-')[0];
        if (receivedLocale !== siteLocale()) throw new Error('Page language mismatch');
        if (!source || !source.children.length || !/^[a-z-]+$/.test(key || '') || key === 'home') {
            throw new Error('Missing page content');
        }
        const section = document.createElement('section');
        section.className = 'stream-page';
        section.dataset.page = key;
        section.dataset.source = destination.pathname;
        for (const child of source.children) section.append(document.importNode(child, true));
        // Imported content never executes scripts or brings another header/footer.
        section.querySelectorAll('script').forEach(script => script.remove());
        section.querySelector(':scope > .group-header .sub-nav-pills')?.remove();

        // Some standalone pages share wrapper IDs. Keep anchors and labels valid.
        const renamed = new Map();
        section.querySelectorAll('[id]').forEach(element => {
            if (!document.getElementById(element.id)) return;
            const previous = element.id;
            element.id = `stream-${key}-${previous}`;
            renamed.set(previous, element.id);
        });
        section.querySelectorAll('[href], [for], [aria-labelledby], [aria-controls], [aria-describedby]').forEach(element => {
            const href = element.getAttribute('href');
            if (href?.startsWith('#') && renamed.has(href.slice(1))) element.setAttribute('href', '#' + renamed.get(href.slice(1)));
            for (const attribute of ['for', 'aria-labelledby', 'aria-controls', 'aria-describedby']) {
                const value = element.getAttribute(attribute);
                if (value) element.setAttribute(attribute, value.split(/\s+/).map(id => renamed.get(id) || id).join(' '));
            }
        });
        // Resolve relative resources against the fetched page, not the starting URL.
        section.querySelectorAll('[src], [href], [poster], [action]').forEach(element => {
            for (const attribute of ['src', 'href', 'poster', 'action']) {
                const value = element.getAttribute(attribute);
                if (value && !value.startsWith('#')) element.setAttribute(attribute, new URL(value, destination).href);
            }
        });
        const title = section.querySelector(':scope > .group-header h1');
        if (title) {
            const heading = document.createElement('h2');
            heading.className = title.className;
            heading.id = `stream-${key}-title`;
            const permalink = document.createElement('a');
            permalink.href = destination.href;
            permalink.textContent = title.textContent;
            permalink.className = 'stream-permalink';
            heading.append(permalink);
            title.replaceWith(heading);
            section.setAttribute('aria-labelledby', heading.id);
        }
        return section;
    }

    async function loadNext() {
        if (finished) return;
        const destination = new URL(link.href);
        if (destination.origin !== window.location.origin || visited.has(destination.pathname)) {
            failed = true;
            render();
            return;
        }
        failed = false;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        render(true);
        try {
            const response = await fetch(destination.href, { signal: controller.signal, credentials: 'same-origin' });
            if (!response.ok || response.redirected) throw new Error('Page request failed');
            const html = await response.text();
            const page = new DOMParser().parseFromString(html, 'text/html');
            const section = prepareSection(page, destination);
            const next = page.getElementById('mobile-next-link');
            panel.before(section);
            visited.add(destination.pathname);
            if (next) {
                link.href = siteLocalePath(new URL(next.getAttribute('href'), destination).href);
                label.textContent = next.querySelector('.next-page-label').textContent;
                description.textContent = next.querySelector('.mobile-next-description').textContent;
            } else {
                finished = true;
                observer?.disconnect();
            }
            // Page-specific controls must also work when reached by scrolling.
            enhanceStreamSection(section);
            setupPreviews(section);
            document.dispatchEvent(new CustomEvent('site:section-added', { detail: { section } }));
        } catch {
            failed = true;
        } finally {
            clearTimeout(timeout);
            render();
        }
    }

    // A menu jump and a scroll near the end can request the same next section.
    function advance() {
        if (!requestInFlight) requestInFlight = loadNext().finally(() => {
            requestInFlight = null;
            scheduleCheck();
        });
        return requestInFlight;
    }

    document.querySelector('.navbar').addEventListener('click', async event => {
        const target = event.target.closest('a[data-nav-page]');
        if (!target || event.defaultPrevented || event.button !== 0
            || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // Capture the click before the standalone lecture filter can handle it.
        event.stopPropagation();
        if (document.getElementById('nav-links').classList.contains('active')) {
            document.getElementById('mobile-menu-btn').click();
        }
        const requested = target.dataset.navPage;
        const current = ++navigation;
        const find = () => requested === 'home' ? document.getElementById('home-about')
            : main.querySelector(`.stream-page[data-page="${requested}"]`);
        let section = find();
        while (!section && !finished && current === navigation) {
            await advance();
            if (failed) break;
            section = find();
        }
        if (current !== navigation) return;
        if (!section) {
            window.location.assign(target.href);
            return;
        }
        if (requested === 'lectures') {
            const category = target.dataset.lectureCategory || '전체';
            Array.from(section.querySelectorAll('.lecture-filter')).find(button => button.dataset.category === category)?.click();
        }
        const heading = section.querySelector('.group-header > h2') || section;
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
        section.scrollIntoView({ block: 'start', behavior: 'instant' });
    }, true);

    const observer = window.IntersectionObserver
        ? new IntersectionObserver(scheduleCheck, { rootMargin: '0px 0px 1800px 0px' }) : null;
    observer?.observe(panel);
    // Scrolling also handles short pages that leave the observer intersecting.
    window.addEventListener('scroll', scheduleCheck, { passive: true });
    window.addEventListener('resize', () => {
        previews.forEach(renderPreview);
        scheduleCheck();
    }, { passive: true });
    window.addEventListener('pageshow', scheduleCheck);
    document.addEventListener('visibilitychange', scheduleCheck);
    document.addEventListener('site:content-resized', scheduleCheck);
    document.addEventListener('site:list-filtered', event => {
        const preview = previews.get(event.detail.list);
        if (!preview) return;
        preview.expanded = false;
        renderPreview(preview);
        scheduleCheck();
    });
    window.addEventListener('online', () => { if (failed) { failed = false; render(); scheduleCheck(); } });
    retry.addEventListener('click', advance);
    link.addEventListener('click', event => {
        if (failed || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        advance();
    });

    setupPreviews(main);
    render();
    scheduleCheck();
}
