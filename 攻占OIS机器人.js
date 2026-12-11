// ==UserScript==
// @name         攻占OIS机器人
// @namespace    scvzrv/Conquer_OIS
// @version      7.0
// @description  攻占OIS机器人（持续更新多项功能）
// @updateURL    https://raw.githubusercontent.com/scvzrv/Conquer_OIS/refs/heads/main/%E6%94%BB%E5%8D%A0OIS%E6%9C%BA%E5%99%A8%E4%BA%BA.js
// @downloadURL  https://raw.githubusercontent.com/scvzrv/Conquer_OIS/refs/heads/main/%E6%94%BB%E5%8D%A0OIS%E6%9C%BA%E5%99%A8%E4%BA%BA.js
// @match        http://ois.aplushk.com/file/job/stamper/*
// @match        https://ois.aplushk.com/file/job/stamper/*
// @match        http://ois.aplushk.com/Portal/task/teamdtpList*
// @match        https://ois.aplushk.com/Portal/task/teamdtpList*
// @match        http://ois.aplushk.com/Portal/config/dtpStatus*
// @match        https://ois.aplushk.com/Portal/config/dtpStatus*
// ↓↓↓ @run-at：★ 不能改成 document-start —— 助手模块启动时要往 document.body 挂小窗，那个时点 body 还不存在会直接报错、两个模块一起挂。document-end = 网页结构一就绪就跑（不等图片）。
// @run-at       document-end
// ↓↓↓ @noframes：不在网页里嵌套的小页面（iframe）里运行。实测 OIS 这两个页面都不涉及，留着它可以彻底杜绝「iframe 里再冒出一个重复小窗」。
// @noframes
// @grant        none
// ==/UserScript==

(function () {
    'use strict';
    if (location.pathname.indexOf('/Portal/task/teamdtpList') !== 0) return;
    const CONFIG = {
        refreshIntervalSec: 45,
        alert: {
        loopIntervalMs: 8000,
        },
        fetchTimeoutMs: 20000,
        sound: {
            preset: 'siren',
            volume: 0.5,
            times: 2,
            intervalMs: 320,
            wave: 'sine',
            baseFreq: 1000
        },
        listTableClass: 'fancyTable',
        excludeSelectors: [
            'nav', 'header', 'footer',
            '.navbar', '.nav', '.sidebar', '.menu', '.breadcrumb',
            '#nav', '#header', '#sidebar', '#menu',
        ],
        forceStrategy: 'auto',
        statusWords: ['01 Preparing', '02 Pending at DTP', '03 Assigned', '04 Processing'],
        debug: false,
    };
    const SOUND_PRESETS = [
        { value: 'siren', label: '扫频警笛', times: 2 },
        { value: 'chime', label: '清脆和弦', times: 4 },
        { value: 'beep', label: '短促嘀声', times: 8 },
        { value: 'ding', label: '叮一声', times: 3 }
    ];
    const KEY = 'oisw_';
    const SCRIPT_VERSION = '7.0';
    const BASELINE_FMT = 1;
    function save(k, v) {
        try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (err) {
        }
    }
    function load(k, def) {
        try {
            const v = localStorage.getItem(KEY + k);
            return v === null ? def : JSON.parse(v);
        } catch (err) { return def; }
    }
    function diffItems(baseline, current) {
        const empty = { changed: false, reason: '', foundSt: null };
        if (!baseline || !baseline.items) return empty;
        const map = Object.create(null);
        for (const it of baseline.items) map[it.head] = it.st;
        for (const cur of current.items) {
            const old = map[cur.head];
            if (old === undefined) {
                return { changed: true, reason: '出现了记录里没有的新工作', foundSt: cur.st };
            }
            if (cur.st !== null && old !== null && cur.st < old) {
                return {
                    changed: true,
                    reason: '已有工作的状态从 ' + fmtSt(old) + '退回 ' + fmtSt(cur.st),
                    foundSt: cur.st
                };
            }
        }
        return empty;
    }
    function fmtSt(n) {
        const w = CONFIG.statusWords[n != null ? n - 1 : -1];
        return w || String(n);
    }
const MIN_INTERVAL_SEC = 15;
const MAX_INTERVAL_SEC = 59;
function getIntervalSec() {
    const def = CONFIG.refreshIntervalSec;
    const raw = load('intervalSec', def);
    const v = Number(raw);
    if (!isFinite(v) || v === null || v === '') return def;
    const iv = Math.round(v);
    return (iv >= MIN_INTERVAL_SEC && iv <= MAX_INTERVAL_SEC) ? iv : def;
}
    function hasUsableBaseline(b) {
        return !!b && b.fmt === BASELINE_FMT;
    }
    function log() { if (CONFIG.debug) console.log('[看工作]', ...arguments); }
    function nowStr() {
        const d = new Date();
        const p = (n) => (n < 10 ? '0' : '') + n;
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }
    const ROW_SELECTORS = ['tr', '.x-grid-row', '.x-grid-item', '[role="row"]', '.list-row', '.row'];
    function pickRowSelector(node) {
        for (let i = 0; i < ROW_SELECTORS.length; i++) {
            if (node.querySelectorAll(ROW_SELECTORS[i]).length > 0) return ROW_SELECTORS[i];
        }
        return null;
    }
    function isPageShell(n) {
        if (!n || n.nodeType !== 1) return true;
        const t = (n.tagName || '').toLowerCase();
        return t === 'html' || t === 'body' || t === 'head';
    }
    function hasClass(el, cls) {
        if (!el || typeof el.className !== 'string' || !cls) return false;
        return (' ' + el.className + ' ').indexOf(' ' + cls + ' ') >= 0;
    }
    function inExcludedArea(el) {
        for (let i = 0; i < CONFIG.excludeSelectors.length; i++) {
            try {
                if (el.closest(CONFIG.excludeSelectors[i])) return true;
            } catch (err) {
            }
        }
        return false;
    }
    function isEmptyNoticeRow(r) {
        const txt = (r.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!txt) return true;
        return txt === 'no data available in table'
            || txt === 'no data available'
            || txt === 'no records found'
            || txt === 'no data';
    }
    function isHeaderRow(r) {
        if (r.querySelector('th')) return true;
        const p = r.parentElement;
        if (p && (p.tagName || '').toLowerCase() === 'thead') return true;
        if (hasClass(r, 'fht-thead') || hasClass(r, 'fht-fixed-header')) return true;
        if (/head|title|caption/i.test(typeof r.className === 'string' ? r.className : '')) return true;
        if (isEmptyNoticeRow(r)) return true;
        return false;
    }
    function findListRoot(root) {
        if (!root || !root.querySelectorAll) return null;
        const forced = CONFIG.forceStrategy;
        if (forced === 'off') return null;
        function byTableClass() {
            const key = CONFIG.listTableClass;
            if (!key) return null;
            const all = root.querySelectorAll('table');
            let best = null, bestRows = -1;
            for (let i = 0; i < all.length; i++) {
                const t = all[i];
                if (!hasClass(t, key)) continue;
                if (inExcludedArea(t)) continue;
                const rows = t.querySelectorAll('tr').length;
                if (rows > bestRows) { bestRows = rows; best = t; }
            }
            return best;
        }
        function byMostRows() {
            const all = root.querySelectorAll('table');
            let best = null, bestRows = 1;
            for (let i = 0; i < all.length; i++) {
                const t = all[i];
                if (inExcludedArea(t)) continue;
                if (hasClass(t, 'fht-thead')) continue;
                const rows = t.querySelectorAll('tr').length;
                if (rows > bestRows) { bestRows = rows; best = t; }
            }
            return best;
        }
        const order = (!forced || forced === 'auto') ? ['table', 'rows'] : [forced];
        for (const how of order) {
            let node = null;
            if (how === 'table') node = byTableClass();
            else if (how === 'rows') node = byMostRows();
            if (node && !isPageShell(node)) return { node: node, how: how };
        }
        return null;
    }
    function pickRows(list) {
        const node = list.node;
        const rowSel = pickRowSelector(node) || 'tr';
        let rows = Array.prototype.slice.call(node.querySelectorAll(rowSel));
        const tbodies = node.querySelectorAll('tbody');
        if (tbodies.length === 1) {
            const inBody = Array.prototype.slice.call(tbodies[0].querySelectorAll(rowSel));
            if (inBody.length) rows = inBody;
        }
        return rows.filter(function (r) {
            return !isHeaderRow(r) && !inExcludedArea(r);
        });
    }
    function splitRow(row) {
        const cells = Array.prototype.slice.call(row.cells || [])
            .map(function (c) { return (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim(); });
        let text = cells.length ? cells.join(' | ') : (row.textContent || '').replace(/\s+/g, ' ').trim();
        let st = null, cutAt = -1;
        for (const w of CONFIG.statusWords) {
            const i = text.indexOf(w);
            if (i >= 0 && (cutAt < 0 || i < cutAt)) {
                cutAt = i;
                st = parseInt(String(w).trim(), 10);
            }
        }
        const head = (cutAt < 0 ? text : text.slice(0, cutAt)).replace(/[\s|]+$/, '').trim();
        return { head: head, st: st };
    }
    function computeState(root) {
        const list = findListRoot(root);
        if (!list) return { total: 0, items: [], ok: false, how: null };
        const rows = pickRows(list);
        const items = [];
        for (let i = 0; i < rows.length; i++) items.push(splitRow(rows[i]));
        return { total: rows.length, items: items, ok: true, how: list.how };
    }
    function presetTimes(v) {
        for (const sp of SOUND_PRESETS) if (sp.value === v) return sp.times;
        return CONFIG.sound.times;
    }
    function validPreset(v) {
        for (const sp of SOUND_PRESETS) if (sp.value === v) return true;
        return false;
    }
    function applyPreset(v, remember) {
        const ok = validPreset(v) ? v : CONFIG.sound.preset;
        CONFIG.sound.preset = ok;
        CONFIG.sound.times = presetTimes(ok);
        if (remember && validPreset(v)) save('preset', ok);
        return ok;
    }
    function getPreset() {
        const v = load('preset', CONFIG.sound.preset);
        return validPreset(v) ? v : CONFIG.sound.preset;
    }
    let audioCtx = null;
    function ensureAudio() {
        try {
            if (!audioCtx) {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return null;
                audioCtx = new AC();
            }
            if (audioCtx.state === 'suspended') audioCtx.resume();
            return audioCtx;
        } catch (err) { return null; }
    }
    document.addEventListener('pointerdown', ensureAudio, { capture: true, passive: true });
    function noteSeq() {
        const p = CONFIG.sound;
        const seq = [];
        const t = Math.max(1, p.times);
        if (p.preset === 'beep') {
            for (let i = 0; i < t; i++) seq.push({ r: 1, d: 0.12 });
        } else if (p.preset === 'ding') {
            for (let i = 0; i < Math.min(t, 3); i++) seq.push({ r: 1.78, d: 0.55 });
        } else if (p.preset === 'siren') {
            const up = [0.65, 0.8, 1.0, 1.25, 1.5];
            for (let i = 0; i < t; i++) {
                for (const r of up) seq.push({ r: r, d: 0.09 });
                for (let j = up.length - 1; j >= 0; j--) seq.push({ r: up[j], d: 0.09 });
            }
        } else {
            for (let i = 0; i < t; i++) {
                seq.push({ r: 1, d: 0.11 });
                seq.push({ r: 1.26, d: 0.11 });
                seq.push({ r: 1.5, d: 0.17 });
            }
        }
        return seq;
    }
    function playSound() {
        const ctx = ensureAudio();
        if (!ctx || ctx.state !== 'running') return false;
        const p = CONFIG.sound;
        const vol = Math.min(1, Math.max(0.01, Number(p.volume)));
        let t = ctx.currentTime + 0.05;
        for (const note of noteSeq()) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = p.wave || 'sine';
            osc.frequency.setValueAtTime(Math.round(p.baseFreq * note.r), t);
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + note.d);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + note.d + 0.02);
            t += Math.max(note.d + 0.05, p.intervalMs / 1000);
        }
        return true;
    }
    function el(tag, style, text) {
        const e = document.createElement(tag);
        if (style) Object.assign(e.style, style);
        if (text != null) e.textContent = text;
        return e;
    }
    const panel = el('div', {
        position: 'fixed', left: '50%', top:'auto', bottom: '16px', transform: 'translateX(-50%)',
        zIndex: '2147483000', width: '236px', background: '#ededed', color: '#000000',
        border: '1px solid #c9d1d9', borderRadius: '8px',
        boxShadow: '0 4px 16px rgba(0,0,0,.2)',
        font: '13px/1.7 "Microsoft YaHei", sans-serif', userSelect: 'none'
    });
    const head = el('div', {
        background: '#1a73e8', color: '#fff', padding: '4px 10px',
        cursor: 'move', fontWeight: 'bold'
    });
    head.appendChild(document.createTextNode('OIS看工作助手'));
    head.appendChild(el('span', {
        marginLeft: '6px', fontWeight: 'normal', opacity: '0.75'
    }, 'v' + SCRIPT_VERSION));
    panel.appendChild(head);
    const body = el('div', { padding: '8px 10px' });
    panel.appendChild(body);
const baseRow = el('div');
        const hintRow = el('div', { color: '#c62828', display: 'none' });
        const cmpRow = el('div');
        const infoRow = el('div', { color: '#000000' });
        const intervalRow = el('div', { color: '#000000', display: 'flex', alignItems: 'center', gap: '4px' });
        const lastRow = el('div', { color: '#000000' });
        const toastRow = el('div', {
            color: '#2e7d32', background: '#e8f5e9', borderRadius: '3px',
            padding: '2px 6px', marginTop: '4px', display: 'none'
        });
        const warnRow = el('div', { color: '#c62828', marginTop: '4px', display: 'none' });
        const alertRow = el('div', {
            color: '#c62828', background: '#ffebee', borderRadius: '3px',
            padding: '2px 6px', marginTop: '4px', display: 'none', fontWeight: 'bold'
        });
        const ctrlRow = el('div', { marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' });
        const soundRow = el('div', { marginTop: '6px', display: 'flex', alignItems: 'center', gap: '4px', color: '#000000' });
        body.appendChild(baseRow);
        body.appendChild(hintRow);
        body.appendChild(cmpRow);
        body.appendChild(infoRow);
        body.appendChild(intervalRow);
    body.appendChild(lastRow);
    body.appendChild(toastRow);
body.appendChild(warnRow);
        body.appendChild(alertRow);
        body.appendChild(ctrlRow);
    const recBtn = el('button', {
        cursor: 'pointer', border: '1px solid #c9d1d9', borderRadius: '4px',
        background: '#f6f8fa', padding: '3px 8px', font: 'inherit'
    }, '记录当前工作状态');
    ctrlRow.appendChild(recBtn);
    const lbl = el('label', { display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' });
    const soundCb = document.createElement('input');
    soundCb.type = 'checkbox';
    lbl.appendChild(soundCb);
    lbl.appendChild(document.createTextNode('开启看工作'));
    ctrlRow.appendChild(lbl);
    intervalRow.appendChild(document.createTextNode('后台刷新'));
    const intervalInput = document.createElement('input');
    intervalInput.type = 'text';
    intervalInput.value = String(getIntervalSec());
    Object.assign(intervalInput.style, {
        width: '42px', font: 'inherit', textAlign: 'center',
        border: '1px solid #c9d1d9', borderRadius: '3px', padding: '1px 3px'
    });
    intervalRow.appendChild(intervalInput);
    intervalRow.appendChild(document.createTextNode('秒'));
    function commitInterval() {
        const before = getIntervalSec();
        const raw = intervalInput.value;
        const v = Number(raw);
        const iv = (raw === '' || !isFinite(v)) ? NaN : Math.round(v);
        if (isFinite(iv) && iv >= MIN_INTERVAL_SEC && iv <= MAX_INTERVAL_SEC) {
            save('intervalSec', iv);
            if (iv !== before) {
                toast('✓ 已改为 ' + iv + ' 秒刷新');
                lastRefreshAt = Date.now();
            }
        } else {
            showWarn('刷新间隔只能填 ' + MIN_INTERVAL_SEC + '~' + MAX_INTERVAL_SEC + ' 秒，已恢复为 ' + before + ' 秒');
        }
        intervalInput.value = String(getIntervalSec());
        updatePanel();
    }
    intervalInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); commitInterval(); }
    });
    intervalInput.addEventListener('blur', commitInterval);
    soundRow.appendChild(document.createTextNode('提示音'));
    const presetSel = document.createElement('select');
    for (const sp of SOUND_PRESETS) {
        const op = document.createElement('option');
        op.value = sp.value;
        op.textContent = sp.label;
        presetSel.appendChild(op);
    }
    Object.assign(presetSel.style, {
        flex: '1', minWidth: '0',
        font: 'inherit', color: '#333',
        border: '1px solid #c9d1d9', borderRadius: '3px', padding: '1px 2px'
    });
    soundRow.appendChild(presetSel);
    body.appendChild(soundRow);
    const my位置顺序 = ['左上', '上中', '右上', '左中', '正中', '右中', '左下', '下中', '右下'];
    const my位置表 = {
        左上: { left: '16px', top: '16px', right: 'auto', bottom: 'auto', transform: 'none' },
        上中: { left: '50%', top: '16px', right: 'auto', bottom: 'auto', transform: 'translateX(-50%)' },
        右上: { left: 'auto', top: '16px', right: '16px', bottom: 'auto', transform: 'none' },
        左中: { left: '16px', top: '50%', right: 'auto', bottom: 'auto', transform: 'translateY(-50%)' },
        正中: { left: '50%', top: '50%', right: 'auto', bottom: 'auto', transform: 'translate(-50%,-50%)' },
        右中: { left: 'auto', top: '50%', right: '16px', bottom: 'auto', transform: 'translateY(-50%)' },
        左下: { left: '16px', top: 'auto', right: 'auto', bottom: '16px', transform: 'none' },
        下中: { left: '50%', top: 'auto', right: 'auto', bottom: '16px', transform: 'translateX(-50%)' },
        右下: { left: 'auto', top: 'auto', right: '16px', bottom: '16px', transform: 'none' }
    };
    function my设位置(my名) {
        const my设 = my位置表[my名];
        if (!my设) return;
        panel.style.left = my设.left;
        panel.style.top = my设.top;
        panel.style.right = my设.right;
        panel.style.bottom = my设.bottom;
        panel.style.transform = my设.transform;
    }
    function my标位置(my名) {
        my位置顺序.forEach(function (my键) {
            const my钮 = my位置钮们[my键];
            const 我是 = (my键 === my名);
            my钮.style.background = 我是 ? '#1a73e8' : '#f6f8fa';
            my钮.style.color = 我是 ? '#ffffff' : '#9aa0a6';
            my钮.textContent = 我是 ? '●' : '·';
        });
    }
    const posRow = el('div', { marginTop: '6px', display: 'flex', alignItems: 'center', gap: '6px', color: '#000000' });
    posRow.appendChild(document.createTextNode('弹窗位置'));
    const posGrid = el('div', {
        display: 'grid', gridTemplateColumns: 'repeat(3, 18px)',
        gridAutoRows: '18px', gap: '2px'
    });
    const my位置钮们 = {};
    my位置顺序.forEach(function (my名) {
        const my钮 = el('button', {
            cursor: 'pointer', border: '1px solid #c9d1d9', borderRadius: '3px',
            background: '#f6f8fa', padding: '0', width: '18px', height: '18px',
            font: '10px/16px "Microsoft YaHei",sans-serif', color: '#9aa0a6'
        }, '·');
        my钮.type = 'button';
        my钮.title = my名;
        my钮.addEventListener('click', function () {
            my设位置(my名);
            save('pos', my名);
            my标位置(my名);
        });
        my位置钮们[my名] = my钮;
        posGrid.appendChild(my钮);
    });
    posRow.appendChild(posGrid);
    body.appendChild(posRow);
    presetSel.value = applyPreset(getPreset(), false);
    presetSel.addEventListener('change', function () {
        presetSel.value = applyPreset(presetSel.value, true);
        ensureAudio();
        if (!playSound()) showWarn('声音被浏览器拦了，再点一下「提示音」试试');
    });
    let drag = null;
    head.addEventListener('mousedown', function (e) {
        const rect = panel.getBoundingClientRect();
        drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
        panel.style.transform = 'none';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.left = rect.left + 'px';
        panel.style.top = rect.top + 'px';
        my标位置(null);
        e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
        if (!drag) return;
        panel.style.left = Math.max(0, e.clientX - drag.dx) + 'px';
        panel.style.top = Math.max(0, e.clientY - drag.dy) + 'px';
    });
    document.addEventListener('mouseup', function () { drag = null; });
    let warnTimer = null;
    function showWarn(msg) {
        warnRow.textContent = '⚠ ' + msg;
        warnRow.style.display = 'block';
        clearTimeout(warnTimer);
        warnTimer = setTimeout(function () { warnRow.style.display = 'none'; }, 12000);
    }
    let currentState = null;
    let countdownSec = null;
    let lastRefreshStr = '—';
    let alertLoopTimer = null;
    function updatePanel() {
        const st = currentState || { total: 0, items: [], ok: false };
        const base = load('baseline', null);
        const usable = hasUsableBaseline(base);
        const baseTotal = usable ? base.total : null;
        if (baseTotal === null) {
            baseRow.textContent = '上次记录：未记录';
            baseRow.style.color = '#000000';
            hintRow.textContent = '请点下方「记录当前工作状态」建立基准';
            hintRow.style.display = 'block';
            cmpRow.textContent = '现在：　　' + st.total + ' 条';
            cmpRow.style.color = '#000000';
        } else {
            const diff = baseTotal !== st.total || isAlerting();
            baseRow.textContent = '上次记录：' + baseTotal + ' 条';
            baseRow.style.color = '#000000';
            hintRow.style.display = 'none';
            cmpRow.textContent = '现在：　　' + st.total + ' 条' + (diff ? '　❗有变化' : '');
            cmpRow.style.color = diff ? '#c62828' : '#007106';
        }
        infoRow.textContent = countdownSec === null
            ? '已暂停（页面在前台，不刷新）'
            : '下次刷新：' + countdownSec + '秒';
        lastRow.textContent = '上次自动刷新：' + lastRefreshStr;
        if (isAlerting()) {
            alertRow.style.whiteSpace = 'pre-wrap';
            if (alertReason === NO_BASELINE) {
                alertRow.textContent =
                    '⚠ 还没有基准，无法判断有没有新工作\n请点「记录当前工作状态」建立基准';
            } else {
                alertRow.textContent = '🔔 有新工作，正在提醒…'
                    + (alertReason ? '\n（' + alertReason + '）' : '');
            }
            alertRow.style.display = 'block';
        } else if (alertRow.style.display !== 'none') {
            alertRow.style.display = 'none';
        }
    }
    let toastTimer = null;
    function toast(msg) {
        toastRow.textContent = msg;
        toastRow.style.display = 'block';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastRow.style.display = 'none'; }, 3000);
    }
    const ALERT_KEY = 'alerting';
    var NO_BASELINE = '__NO_BASELINE__';
    function isAlerting() { return load(ALERT_KEY, false) === true; }
    function startAlerting() {
        const already = isAlerting();
        save(ALERT_KEY, true);
        if (already && alertLoopTimer) return;
        beepOnce();
        clearInterval(alertLoopTimer);
        alertLoopTimer = setInterval(beepOnce, CONFIG.alert.loopIntervalMs);
        updatePanel();
    }
    function stopAlerting() {
        clearInterval(alertLoopTimer);
        alertLoopTimer = null;
        if (isAlerting()) save(ALERT_KEY, false);
        updatePanel();
    }
    function beepOnce() {
        const ok = playSound();
        if (!ok && !alertWarned) {
            alertWarned = true;
            showWarn('声音被浏览器拦了，点一下页面任意位置即可恢复');
        }
    }
    let alertWarned = false;
    function my网络异常发声提醒() {
        if (!load('sound', true)) return;
        beepOnce();
    }
    function saveBaseline(st) {
        save('baseline', { fmt: BASELINE_FMT, total: st.total, items: st.items || [], at: Date.now() });
    }
    function maybeAlert(st) {
        if (!st || !st.ok) return;
        const base = load('baseline', null);
        if (!hasUsableBaseline(base)) {
            const soundOn = load('sound', true);
            if (soundOn && st.total > 0) {
                alertReason = NO_BASELINE;
                save('alertReason', NO_BASELINE);
                startAlerting();
            } else {
                if (isAlerting()) stopAlerting();
            }
            updatePanel();
            return;
        }
        const d = diffItems(base, st);
        if (!d.changed) {
            if (isAlerting()) stopAlerting();
            saveBaseline(st);
            updatePanel();
            return;
        }
        if (!load('sound', true)) {
            return;
        }
        alertReason = d.reason;
        save('alertReason', d.reason);
        startAlerting();
    }
    var alertReason = load('alertReason', '');
    let lastActivity = Date.now();
    let lastPointerAt = 0;
    let blurAt = 0;
    const BG_KEY = 'oisw_atBackground';
    function saveBackgroundFlag(v) {
        try { sessionStorage.setItem(BG_KEY, v ? '1' : '0'); } catch (err) {
        }
    }
    function readBackgroundFlag() {
        try { return sessionStorage.getItem(BG_KEY) === '1'; } catch (err) { return false; }
    }
    if (readBackgroundFlag()) {
        const unfocused = document.hasFocus && !document.hasFocus();
        if (unfocused || document.hidden) {
            blurAt = Date.now() - 2000;
            setTimeout(function () {
                if (!blurAt) return;
                const back = (document.hasFocus && document.hasFocus()) && !document.hidden;
                if (back) {
                    blurAt = 0;
                    saveBackgroundFlag(false);
                }
            }, 600);
        }
    }
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (t) {
        document.addEventListener(t, function () {
            lastActivity = Date.now();
            lastPointerAt = Date.now();
        }, { passive: true, capture: true });
    });
    function pageActive() {
        const focused = document.hasFocus && document.hasFocus();
        if (focused) {
            blurAt = 0;
            return true;
        }
        if (!blurAt) blurAt = Date.now() - 1000;
        return Date.now() - blurAt < 1000;
    }
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            blurAt = 0;
            saveBackgroundFlag(true);
            lastRefreshAt = Date.now();
        } else {
            blurAt = 0;
            saveBackgroundFlag(false);
            lastRefreshAt = Date.now();
            lastActivity = Date.now();
        }
    });
    window.addEventListener('blur', function () {
        if (blurAt && Date.now() - blurAt < 2000) return;
        blurAt = Date.now();
        saveBackgroundFlag(true);
        lastRefreshAt = Date.now();
    });
    window.addEventListener('focus', function () {
        blurAt = 0;
        saveBackgroundFlag(false);
        lastRefreshAt = Date.now();
        if (isAlerting()) stopAlerting();
    });
    let lastRefreshAt = Date.now();
    let refreshing = false;
    let refreshWatchdog = null;
    (function restoreRefreshState() {
        let at = 0, str = null;
        try {
            at = Number(localStorage.getItem(KEY + 'nextRefreshAt'));
            str = localStorage.getItem(KEY + 'lastRefreshStr');
        } catch (err) {
            log('localStorage 不可用，倒计时不能跨重载延续：' + err.message);
        }
        if (at && at > Date.now()) {
            lastRefreshAt = at - getIntervalSec() * 1000;
        } else if (at) {
            lastRefreshAt = Date.now();
        }
        if (str) lastRefreshStr = str;
    })();
    function applyNewState(st) {
        currentState = st;
        updatePanel();
        maybeAlert(st);
    }
    async function doRefresh(manual, byUser) {
        if (refreshing) return;
        let prevReal = 0;
        try { prevReal = Number(localStorage.getItem(KEY + 'lastRealAt')) || 0; } catch (err) { prevReal = 0; }
        const elapsed = Date.now() - prevReal;
        if (!byUser && prevReal && elapsed < getIntervalSec() * 1000) {
            log('距上次刷新仅 ' + Math.round(elapsed / 1000) + ' 秒，本次跳过（防死循环保险）');
            return;
        }
        refreshing = true;
        clearTimeout(refreshWatchdog);
        refreshWatchdog = setTimeout(function () {
            if (!refreshing) return;
            refreshing = false;
            lastRefreshStr = '失败：刷新流程卡住（已自动解锁）';
            lastRefreshAt = Date.now();
            showWarn('刷新流程异常卡住，已自动解锁，下一轮会重试');
            my网络异常发声提醒();
            log('watchdog 触发：refreshing 卡住超过 2 分钟，强制解锁');
            updatePanel();
        }, 120000);
        try {
            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            let timedOut = false;
            let timer = null;
            if (ctrl) {
                timer = setTimeout(function () {
                    timedOut = true;
                    try { ctrl.abort(); } catch (err) {
                    }
                }, CONFIG.fetchTimeoutMs);
            }
            let res;
            try {
                res = await fetch(location.href, {
                    credentials: 'same-origin',
                    signal: ctrl ? ctrl.signal : undefined
                });
            } finally {
                if (timer) clearTimeout(timer);
            }
            if (timedOut) throw new Error('连接超时（' + Math.round(CONFIG.fetchTimeoutMs / 1000) + ' 秒没回应）');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
            if (!findListRoot(doc)) {
                showWarn('没取到工作列表（可能登录过期），本次不刷新');
                my网络异常发声提醒();
                lastRefreshStr = '失败：取不到列表';
                lastRefreshAt = Date.now();
                refreshing = false;
                updatePanel();
                return;
            }
        } catch (err) {
            showWarn('暂时连不上服务器，本次不刷新：' + err.message);
            my网络异常发声提醒();
            lastRefreshStr = '失败：' + err.message;
            lastRefreshAt = Date.now();
            refreshing = false;
            updatePanel();
            return;
        }
        const nextAt = Date.now() + getIntervalSec() * 1000;
        try {
            localStorage.setItem(KEY + 'nextRefreshAt', String(nextAt));
            localStorage.setItem(KEY + 'lastRefreshStr', nowStr());
            localStorage.setItem(KEY + 'lastRealAt', String(Date.now()));
        } catch (err) {
        }
        location.reload();
    }
    setInterval(function () {
        if (Date.now() < Number(sessionStorage.getItem('oisw_freezeUntil') || 0)) return;
        const active = pageActive();
        if (!refreshing) {
            const remain = Math.ceil(getIntervalSec() - (Date.now() - lastRefreshAt) / 1000);
            if (remain <= 0) {
                if (active) {
                    countdownSec = null;
                } else {
                    doRefresh(false);
                }
            } else {
                countdownSec = active ? null : remain;
            }
        }
        updatePanel();
    }, 1000);
    recBtn.addEventListener('click', function () {
        const st = currentState || { total: 0, items: [], ok: false };
        saveBaseline(st);
        alertReason = '';
        save('alertReason', '');
        if (isAlerting()) stopAlerting();
        if (!st.ok) {
            showWarn('当前没识别到工作列表，基准按 0 条记录');
            toast('已记录：0 条（未识别到列表）');
        } else {
            toast('✓ 已记录：' + st.total + ' 条');
        }
        updatePanel();
    });
    soundCb.checked = load('sound', true);
    soundCb.addEventListener('change', function () {
        save('sound', soundCb.checked);
        ensureAudio();
        if (!soundCb.checked) {
            if (isAlerting()) stopAlerting();
            return;
        }
        if (!playSound()) {
            showWarn('声音被浏览器拦了，再点一下复选框试试');
        } else if (currentState) {
            maybeAlert(currentState);
        }
    });
    document.body.appendChild(panel);
    const my存位置 = load('pos', '下中');
    const my有效位置 = my位置表[my存位置] ? my存位置 : '下中';
    my设位置(my有效位置);
    my标位置(my有效位置);
    applyNewState(computeState(document));
    window.__oisDiag = function () {
        const st = computeState(document);
        const lines = [];
        lines.push('=== 脚本识别结果 ===');
        lines.push('total=' + st.total + ' ok=' + st.ok + ' how=' + st.how);
        lines.push('forceStrategy=' + CONFIG.forceStrategy + ' listTableClass=' + CONFIG.listTableClass);
        lines.push('页面hidden=' + document.hidden);
        lines.push('');
        lines.push('=== 每条工作的「表头 + 状态」（判定就靠这两个） ===');
        if (!st.items.length) lines.push('  （没有工作。total=0 是正常的）');
        for (let i = 0; i < st.items.length; i++) {
            lines.push('  [' + (i + 1) + '] 状态=' +
                (st.items[i].st === null ? '未找到' : st.items[i].st + ' / ' + fmtSt(st.items[i].st)));
            lines.push('      表头=' + st.items[i].head);
        }
        const b = load('baseline', null);
        lines.push('');
        lines.push('=== 当前基准 ===');
        if (!hasUsableBaseline(b)) lines.push('  （还没有可用基准 → 请点「记录当前工作状态」建立）');
        else {
            lines.push('  total=' + b.total + '  报警中=' + isAlerting());
            for (let i = 0; i < (b.items || []).length; i++) {
                lines.push('  [' + (i + 1) + '] 状态=' +
                    (b.items[i].st === null ? '未找到' : b.items[i].st + ' / ' + fmtSt(b.items[i].st)) +
                    '　表头=' + b.items[i].head);
            }
            const dd = diffItems(b, st);
            lines.push('  → 判定：' + (dd.changed ? '有新工作（' + dd.reason + '）' : '没新工作'));
        }
        lines.push('');
        lines.push('=== 所有表格（只列出 tr 最多的 8 张） ===');
        const tables = Array.prototype.slice.call(document.querySelectorAll('table'));
        lines.push('table 数量 = ' + tables.length);
        tables.sort(function (a, b) {
            return b.querySelectorAll('tr').length - a.querySelectorAll('tr').length;
        });
        for (let i = 0; i < Math.min(8, tables.length); i++) {
            const t = tables[i];
            lines.push('  #' + i + ' tr=' + t.querySelectorAll('tr').length +
                ' class=' + (t.className || '-') +
                ' 命中列表类=' + hasClass(t, CONFIG.listTableClass) +
                ' 在导航区=' + inExcludedArea(t));
        }
        lines.push('');
        lines.push('=== 导航栏里的链接（这些不算工作） ===');
        const navLinks = document.querySelectorAll(CONFIG.excludeSelectors.join(',') + ' a[href]');
        for (let i = 0; i < Math.min(12, navLinks.length); i++) {
            lines.push('  ' + (navLinks[i].textContent || '').trim().slice(0, 24) +
                '  →  ' + (navLinks[i].getAttribute('href') || '').slice(0, 80));
        }
        lines.push('');
        lines.push('=== 可能的行写法命中数 ===');
        for (const sel of ROW_SELECTORS) {
            lines.push('  ' + sel + ' = ' + document.querySelectorAll(sel).length);
        }
        const list = findListRoot(document);
        if (list) {
            const rows = pickRows(list);
            lines.push('');
            lines.push('=== 容器与前 3 行的 HTML（容器 tag=' +
                (list.node.tagName || '?') + ' id=' + (list.node.id || '-') + '） ===');
            lines.push('--- 容器 ---');
            lines.push(list.node.outerHTML.slice(0, 3000));
            for (let i = 0; i < Math.min(3, rows.length); i++) {
                lines.push('--- 第 ' + (i + 1) + ' 行 ---');
                lines.push(rows[i].outerHTML.slice(0, 1500));
            }
        } else {
            lines.push('');
            lines.push('=== 容器 ===');
            lines.push('!! 根本没找到列表容器（forceStrategy 可手动指定 table / rows / off）');
        }
        return lines.join('\n');
    };
})();
(function () {
    'use strict';
    if (location.pathname.indexOf('/Portal/config/dtpStatus') !== 0) return;
    const my配置 = {
        班次1时间: '09:00',
        班次2时间: '',
        休息分钟: 59,
        检查周期毫秒: 10000,
        命中窗口毫秒: 90000,
        等弹窗毫秒: 6000,
        等刷新毫秒: 4000,
        默认角色: 'member',
    };
    const my状态名 = { 1: 'Online', 2: 'Meal break', 3: 'Offline' };
    const my存储键 = {
        班次1: 'dtpk_morning',
        班次2: 'dtpk_afternoon',
        休息分钟: 'dtpk_breakMin',
        角色: 'dtpk_role',
        已完成: 'dtpk_done'
    };
    const my会话键 = {
        待核对: 'dtpk_pending'
    };
    let my忙碌中 = false;
    function my取元素(my选择器, my根) { return (my根 || document).querySelector(my选择器); }
    function my取元素们(my选择器, my根) { return Array.prototype.slice.call((my根 || document).querySelectorAll(my选择器)); }
    function my记日志() {
        try { console.log.apply(console, ['[自动打卡]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    function my补零(my数) { return (my数 < 10 ? '0' : '') + my数; }
    function my取今天(my日期) {
        my日期 = my日期 || new Date();
        return my日期.getFullYear() + '-' + my补零(my日期.getMonth() + 1) + '-' + my补零(my日期.getDate());
    }
    function my取时分(my日期) {
        my日期 = my日期 || new Date();
        return my补零(my日期.getHours()) + ':' + my补零(my日期.getMinutes());
    }
    function my解析时分(my文本) {
        const my匹配 = /^(\d{1,2}):(\d{2})$/.exec(String(my文本 || '').trim());
        if (!my匹配) return -1;
        const my时 = parseInt(my匹配[1], 10), my分 = parseInt(my匹配[2], 10);
        if (my时 > 23 || my分 > 59) return -1;
        return my时 * 60 + my分;
    }
    function my读存储(my键, my默认值) {
        try { const my值 = localStorage.getItem(my键); return my值 === null ? my默认值 : my值; } catch (my错) { return my默认值; }
    }
    function my写存储(my键, my值) {
        try { localStorage.setItem(my键, my值); } catch (my错) { my记日志('写 localStorage 失败', my键, my错); }
    }
    function my取班次1时间() { return my读存储(my存储键.班次1, my配置.班次1时间); }
    function my取班次2时间() { return my读存储(my存储键.班次2, my配置.班次2时间); }
    function my取休息分钟() {
        const my数 = parseInt(my读存储(my存储键.休息分钟, String(my配置.休息分钟)), 10);
        return (isNaN(my数) || my数 < 1 || my数 > 180) ? my配置.休息分钟 : my数;
    }
    function my取角色() {
        const my值 = my读存储(my存储键.角色, my配置.默认角色);
        return (my值 === 'handler' || my值 === 'member') ? my值 : my配置.默认角色;
    }
    function my写角色(my角色) { my写存储(my存储键.角色, my角色); }
    function my今天打过(my哪天, my哪个点) {
        let my原文;
        try { my原文 = JSON.parse(my读存储(my存储键.已完成, '{}')); } catch (my错) { my原文 = {}; }
        return !!my原文[my哪天 + '|' + my哪个点];
    }
    function my记今天打过(my哪天, my哪个点) {
        let my原文;
        try { my原文 = JSON.parse(my读存储(my存储键.已完成, '{}')); } catch (my错) { my原文 = {}; }
        const my新的 = {};
        for (const my键 in my原文) { if (my键.indexOf(my哪天 + '|') === 0) my新的[my键] = my原文[my键]; }
        my新的[my哪天 + '|' + my哪个点] = Date.now();
        my写存储(my存储键.已完成, JSON.stringify(my新的));
    }
    function my找我的行() {
        const my链接 = my取元素('#login-user a');
        const my工号 = my链接 ? String(my链接.getAttribute('title') || '').trim() : '';
        if (!my工号) return { 可以: false, 原因: '读不到右上角的登录信息' };
        const my行 = document.querySelector('tr[attr-userid="' + my工号 + '"]');
        if (!my行) return { 可以: false, 原因: '表格里找不到 userid=' + my工号 + ' 这一行' };
        const my格们 = my行.children;
        const my姓名 = (my格们[1] && my格们[1].textContent) ? my格们[1].textContent.trim() : ('userid ' + my工号);
        const my原文 = parseInt(my行.getAttribute('attr-dtp_status'), 10);
        return { 可以: true, 工号: my工号, 行: my行, 姓名: my姓名, 状态: isNaN(my原文) ? 0 : my原文 };
    }
    function my当前状态码() {
        const my我 = my找我的行();
        return my我.可以 ? my我.状态 : -1;
    }
    function my等待(my条件, my超时, my回调) {
        const my起始时刻 = Date.now();
        (function my轮询() {
            let my可以 = false;
            try { my可以 = !!my条件(); } catch (my错) { my可以 = false; }
            if (my可以) { my回调(true); return; }
            if (Date.now() - my起始时刻 > my超时) { my回调(false); return; }
            setTimeout(my轮询, 120);
        })();
    }
    function my弹窗已开() {
        const my弹窗 = my取元素('#dtpStatusModal');
        if (!my弹窗) return false;
        if (my弹窗.classList.contains('in')) return true;
        const my显示 = my弹窗.style.display;
        return !!my显示 && my显示 !== 'none';
    }
    let my面板 = null;
    function my造元素(my标签, my样式, my文字) {
        const my节点 = document.createElement(my标签);
        if (my样式) { for (const my样式名 in my样式) my节点.style[my样式名] = my样式[my样式名]; }
        if (my文字 != null) my节点.textContent = my文字;
        return my节点;
    }
    function my造按钮(my按钮字, my底色, my点击时) {
        const my按钮 = my造元素('button', {
            padding: '6px 15px', marginRight: '9px', cursor: 'pointer',
            border: '1px solid ' + my底色, borderRadius: '6px',
            background: my底色, color: '#fff', font: '18px/1 "Microsoft YaHei", sans-serif'
        }, my按钮字);
        my按钮.type = 'button';
        my按钮.addEventListener('click', my点击时);
        return my按钮;
    }
    function my造时间框(my初值, my保存时) {
        const my输入框 = my造元素('input', {
            width: '110px', marginRight: '9px', padding: '2px 5px',
            border: '1px solid #c9d1d9', borderRadius: '5px',
            font: '18px/1.4 "Microsoft YaHei", sans-serif', color: '#000'
        });
        my输入框.type = 'time';
        my输入框.value = my初值 || '';
        my输入框.addEventListener('change', function () { my保存时(my输入框.value); });
        return my输入框;
    }
    function my建面板() {
        const my面板盒 = my造元素('div', {
            position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
            zIndex: '2147483000', width: '495px', background: '#ededed', color: '#000000',
            border: '1px solid #c9d1d9', borderRadius: '12px',
            boxShadow: '0 6px 24px rgba(0,0,0,.2)',
            font: '18px/1.7 "Microsoft YaHei", sans-serif', userSelect: 'none',
            padding: '12px 15px', transition: 'opacity .15s'
        });
        const my标题行 = my造元素('div', { fontWeight: 'bold', marginBottom: '6px' }, '打卡助手');
        my面板盒.appendChild(my标题行);
        const my身份行 = my造元素('div', { marginBottom: '6px' }, '当前：读取中…');
        my面板盒.appendChild(my身份行);
        const my第一行 = my造元素('div', { display: 'flex', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' });
        my第一行.appendChild(my造按钮('上班', '#1a73e8', function () { my执行打卡(1, '上班'); }));
        my第一行.appendChild(my造元素('span', { marginRight: '3px' }, '班次1'));
        const my班次1框 = my造时间框(my取班次1时间(), function (my值) { my写存储(my存储键.班次1, my值); my记日志('班次1 时间改为', my值); });
        my第一行.appendChild(my班次1框);
        my第一行.appendChild(my造元素('span', { marginRight: '3px' }, '班次2'));
        const my班次2框 = my造时间框(my取班次2时间(), function (my值) { my写存储(my存储键.班次2, my值); my记日志('班次2 时间改为', my值); });
        my第一行.appendChild(my班次2框);
        my面板盒.appendChild(my第一行);
        const my第二行 = my造元素('div', { display: 'flex', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' });
        my第二行.appendChild(my造按钮('休息', '#f29900', function () { my执行休息(); }));
        const my分钟框 = my造元素('input', {
            width: '69px', marginRight: '6px', padding: '2px 5px',
            border: '1px solid #c9d1d9', borderRadius: '5px',
            font: '18px "Microsoft YaHei", sans-serif', color: '#000'
        });
        my分钟框.type = 'number'; my分钟框.min = '1'; my分钟框.max = '180';
        my分钟框.value = String(my取休息分钟());
        my分钟框.addEventListener('change', function () {
            const my数 = parseInt(my分钟框.value, 10);
            if (!isNaN(my数) && my数 >= 1 && my数 <= 180) { my写存储(my存储键.休息分钟, String(my数)); my记日志('休息分钟数改为', my数); }
            else { my分钟框.value = String(my取休息分钟()); }
        });
        my第二行.appendChild(my分钟框);
        my第二行.appendChild(my造元素('span', {}, '分钟后自动上班'));
        my面板盒.appendChild(my第二行);
        const my第三行 = my造元素('div', { marginBottom: '6px' });
        my第三行.appendChild(my造按钮('下班', '#c62828', function () { my执行打卡(3, '下班'); }));
        my面板盒.appendChild(my第三行);
        const my角色行 = my造元素('div', { display: 'flex', alignItems: 'center', marginBottom: '6px' });
        const my角色框们 = [];
        const my造角色框 = function (my字, my值) {
            const my标 = my造元素('label', { marginRight: '14px', cursor: 'pointer', fontSize: '16px' });
            const my框 = my造元素('input', { verticalAlign: 'middle', marginRight: '4px', cursor: 'pointer' });
            my框.type = 'checkbox';
            my框.checked = (my取角色() === my值);
            my框.setAttribute('data-role', my值);
            my框.addEventListener('change', function () {
                if (my框.checked) {
                    my角色框们.forEach(function (my别) { if (my别 !== my框) my别.checked = false; });
                    my写角色(my值);
                    my记日志('打卡身份改为', my值);
                } else {
                    my框.checked = true;
                }
            });
            my标.appendChild(my框);
            my标.appendChild(document.createTextNode(my字));
            my角色框们.push(my框);
            return my标;
        };
        my角色行.appendChild(my造角色框('Member', 'member'));
        my角色行.appendChild(my造角色框('Handler', 'handler'));
        my面板盒.appendChild(my角色行);
        const my状态行 = my造元素('div', { color: '#000', borderTop: '1px solid #d8d8d8', paddingTop: '6px' }, '');
        my面板盒.appendChild(my状态行);
        return {
            面板盒: my面板盒, 标题行: my标题行, 身份行: my身份行,
            班次1框: my班次1框, 班次2框: my班次2框, 分钟框: my分钟框, 状态行: my状态行
        };
    }
    function my写状态(my文字, my是错) {
        if (!my面板) return;
        my面板.状态行.textContent = my文字;
        my面板.状态行.style.color = my是错 ? '#c62828' : '#000000';
    }
    function my刷新身份行() {
        if (!my面板) return;
        const my我 = my找我的行();
        if (my我.可以) {
            my面板.身份行.textContent = '当前：' + my我.姓名 + '　状态：' + (my状态名[my我.状态] || ('未知(' + my我.状态 + ')'));
            my面板.身份行.style.color = '#000000';
        } else {
            my面板.身份行.textContent = '当前：' + my我.原因;
            my面板.身份行.style.color = '#c62828';
        }
    }
    function my让开面板(my让开) {
        if (!my面板) return;
        my面板.面板盒.style.opacity = my让开 ? '0.25' : '1';
        my面板.面板盒.style.pointerEvents = my让开 ? 'none' : 'auto';
    }
    function my执行打卡(my目标, my动作) {
        if (my忙碌中) { my写状态('正在打卡，等一下…', false); return; }
        const my我 = my找我的行();
        if (!my我.可以) { my写状态('打卡失败：' + my我.原因, true); return; }
        if (my我.状态 === my目标) {
            my写状态('已经是 ' + my状态名[my目标] + '，跳过，没有提交。', false);
            return;
        }
        const my编辑钮 = my我.行.querySelector('a.edit_btn');
        if (!my编辑钮) { my写状态('打卡失败：这一行找不到 Edit 按钮', true); return; }
        my忙碌中 = true;
        my写状态(my动作 + '：正在提交…', false);
        try {
            sessionStorage.setItem(my会话键.待核对, JSON.stringify({ 目标: my目标, 动作: my动作, 时刻: Date.now() }));
        } catch (my错) { }
        my让开面板(true);
        my编辑钮.click();
        my等待(my弹窗已开, my配置.等弹窗毫秒, function (my已打开) {
            if (!my已打开) {
                my让开面板(false); my忙碌中 = false;
                my清凭证();
                my写状态('打卡失败：等了 ' + Math.round(my配置.等弹窗毫秒 / 1000) + ' 秒，编辑框没弹出来', true);
                return;
            }
            const my下拉 = my取元素('#dtpStatusModal select[name=dtp_status]');
            if (!my下拉) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：编辑框里找不到状态下拉', true); return; }
            const my选项 = my下拉.querySelector('option[value="' + my目标 + '"]');
            if (!my选项) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：下拉里没有值 ' + my目标, true); return; }
            my下拉.value = String(my目标);
            try { my下拉.dispatchEvent(new Event('change', { bubbles: true })); } catch (my错) { }
            if (my目标 === 1) {
                const my角色 = my取角色();
                const my目标框 = my取元素(my角色 === 'handler' ? '#handler_role' : '#member_role');
                if (!my目标框) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：编辑框里找不到角色复选框', true); return; }
                if (!my目标框.checked) my目标框.click();
                if (my角色 === 'handler') {
                    const my要勾 = ['2', '4', '5'];
                    my要勾.forEach(function (my值) {
                        const my框 = my取元素('#dtpStatusModal .multiselect-container input[type=checkbox][value="' + my值 + '"]');
                        if (my框 && !my框.checked) my框.click();
                    });
                    const my没勾全 = my要勾.some(function (my值) {
                        const my框 = my取元素('#dtpStatusModal .multiselect-container input[type=checkbox][value="' + my值 + '"]');
                        return !my框 || !my框.checked;
                    });
                    if (my没勾全) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：Task Cate 三项没勾全', true); return; }
                    my记日志('Handler 上班：Task Cate 三项已勾上');
                }
                const my角色已勾 = my取元素们('#dtpStatusModal .role_checkbox').some(function (my框) { return my框.checked; });
                if (!my角色已勾) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：角色没勾上', true); return; }
            }
            const my保存钮 = my取元素('#dtpStatusModal .JS_dtp_status_save');
            if (!my保存钮) { my让开面板(false); my忙碌中 = false; my清凭证(); my写状态('打卡失败：找不到 Save 按钮', true); return; }
            my保存钮.click();
            setTimeout(function () {
                my让开面板(false); my忙碌中 = false;
                my清凭证();
                my写状态('点了保存，但页面没有刷新 —— 大概率没成功，看页面弹的提示', true);
                my刷新身份行();
            }, my配置.等刷新毫秒);
        });
    }
    function my执行休息() {
        const my分钟数 = my取休息分钟();
        const my回岗时刻 = new Date(Date.now() + my分钟数 * 60000);
        const my回岗时分 = my取时分(my回岗时刻);
        my写存储(my存储键.班次2, my回岗时分);
        if (my面板 && my面板.班次2框) my面板.班次2框.value = my回岗时分;
        my记日志('按了休息：班次2 时间改成', my回岗时分, '(' + my分钟数 + ' 分钟后)');
        my执行打卡(2, '休息');
    }
    function my清凭证() {
        try { sessionStorage.removeItem(my会话键.待核对); } catch (my错) { }
    }
    function my刷新后核对() {
        let my原文 = null;
        try { my原文 = sessionStorage.getItem(my会话键.待核对); } catch (my错) { return; }
        if (!my原文) return;
        my清凭证();
        let my凭证 = null;
        try { my凭证 = JSON.parse(my原文); } catch (my错) { return; }
        if (!my凭证 || !my凭证.目标) return;
        if (Date.now() - (my凭证.时刻 || 0) > 60000) return;
        my等待(function () { return my找我的行().可以; }, 5000, function () {
            const my我 = my找我的行();
            if (!my我.可以) { my写状态('刷回来了，但确认不了结果：' + my我.原因, true); return; }
            if (my我.状态 === my凭证.目标) {
                my写状态('✓ ' + (my凭证.动作 || '') + ' ' + my状态名[my凭证.目标] + ' 成功（' + my取时分() + '）', false);
            } else {
                my写状态('✗ ' + (my凭证.动作 || '') + ' 没成功，现在还是 ' + (my状态名[my我.状态] || my我.状态), true);
            }
            my刷新身份行();
        });
    }
    function my检查时间() {
        if (my忙碌中) return;
        const my现在 = new Date();
        const my今天 = my取今天(my现在);
        const my此刻 = my现在.getTime();
        const my时段们 = [
            { 哪个点: 'am', 时间: my取班次1时间(), 动作: '班次1上班' },
            { 哪个点: 'pm', 时间: my取班次2时间(), 动作: '班次2上班' }
        ];
        for (let my序号 = 0; my序号 < my时段们.length; my序号++) {
            const my时段 = my时段们[my序号];
            const my分钟数 = my解析时分(my时段.时间);
            if (my分钟数 < 0) continue;
            const my目标时刻 = new Date(my现在.getFullYear(), my现在.getMonth(), my现在.getDate(),
                Math.floor(my分钟数 / 60), my分钟数 % 60, 0, 0).getTime();
            const my差值 = my此刻 - my目标时刻;
            if (my差值 < 0 || my差值 > my配置.命中窗口毫秒) continue;
            if (my今天打过(my今天, my时段.哪个点)) continue;
            my记今天打过(my今天, my时段.哪个点);
            my记日志(my时段.动作 + ' 到点了，开始打卡', my时段.时间);
            my执行打卡(1, my时段.动作);
            return;
        }
    }
    const my快捷键表 = {
        Digit1: function () { my执行打卡(1, '上班'); },
        Numpad1: function () { my执行打卡(1, '上班'); },
        Digit2: function () { my执行休息(); },
        Numpad2: function () { my执行休息(); },
        Digit3: function () { my执行打卡(3, '下班'); },
        Numpad3: function () { my执行打卡(3, '下班'); }
    };
    function my挂快捷键() {
        document.addEventListener('keydown', function (my按键事件) {
            if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
            const my动作 = my快捷键表[my按键事件.code];
            if (!my动作) return;
            if (my忙碌中) return;
            const my焦点元素 = my按键事件.target;
            const my标签名 = my焦点元素 ? my焦点元素.tagName : '';
            if (my标签名 === 'INPUT' || my标签名 === 'SELECT' || my标签名 === 'TEXTAREA') return;
            my按键事件.preventDefault();
            my动作();
        }, true);
    }
    function my启动() {
        my面板 = my建面板();
        document.body.appendChild(my面板.面板盒);
        my刷新身份行();
        my刷新后核对();
        my面板.班次1框.value = my取班次1时间();
        my面板.班次2框.value = my取班次2时间();
        my面板.分钟框.value = String(my取休息分钟());
        setInterval(function () {
            my检查时间();
            my刷新身份行();
        }, my配置.检查周期毫秒);
        window.addEventListener('focus', function () { my检查时间(); my刷新身份行(); });
        my挂快捷键();
        my记日志('已启动', { 班次1: my取班次1时间(), 班次2: my取班次2时间() || '(空)', 休息分钟: my取休息分钟() });
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', my启动);
    } else {
        my启动();
    }
})();
(function () {
    'use strict';
    if (location.pathname.indexOf('/Portal/task/teamdtpList') !== 0) return;
    const my配置 = {
        轮询毫秒: 10000,
        一轮最多条: 5,
        冻结秒: 20,
        等弹窗毫秒: 1000,
        等关闭毫秒: 8000,
        条间停顿毫秒: 300,
        提示显示毫秒: 5000,
        音色: {
            波形: 'sine',
            起始频率: 390,
            终止频率: 610,
            时长: 0.25,
            音量: 0.2,
            起音: 0.008,
            响几次: 1,
            间隔: 0.18,
            升调: 1,
            第二音频率: 210,
            第二音延迟: 0.16,
            第二音时长: 0.22
        }
    };
    const my存储键 = {
        开关: 'oidh_auto'
    };
    const my冻结键 = 'oisw_freezeUntil';
    const my看工作键 = 'oisw_sound';
    let my忙着 = false;
    function my取元素(my选择器, my根) { return (my根 || document).querySelector(my选择器); }
    function my取元素们(my选择器, my根) { return Array.prototype.slice.call((my根 || document).querySelectorAll(my选择器)); }
    function my记日志() {
        try { console.log.apply(console, ['[自动填JobHandler]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    function my读存储(my键, my默认值) {
        try { const my值 = localStorage.getItem(my键); return my值 === null ? my默认值 : my值; } catch (my错) { return my默认值; }
    }
    function my写存储(my键, my值) {
        try { localStorage.setItem(my键, my值); } catch (my错) { my记日志('写 localStorage 失败', my键, my错); }
    }
    function my看工作开着() {
        try {
            const my值 = localStorage.getItem(my看工作键);
            if (my值 === null) return false;
            return JSON.parse(my值) === true;
        } catch (my错) { return false; }
    }
    function my等待(my条件, my超时, my回调) {
        const my起始时刻 = Date.now();
        (function my轮询() {
            let my可以 = false;
            try { my可以 = !!my条件(); } catch (my错) { my可以 = false; }
            if (my可以) { my回调(true); return; }
            if (Date.now() - my起始时刻 > my超时) { my回调(false); return; }
            setTimeout(my轮询, 120);
        })();
    }
    let my音频上下文 = null;
    function my解锁音频() {
        try {
            if (!my音频上下文) {
                const my音频类 = window.AudioContext || window.webkitAudioContext;
                if (!my音频类) return null;
                my音频上下文 = new my音频类();
            }
            if (my音频上下文.state === 'suspended') my音频上下文.resume();
            return my音频上下文;
        } catch (my错) { return null; }
    }
    document.addEventListener('pointerdown', my解锁音频, { capture: true, passive: true });
    function my响一声() {
        try {
            const my上下文 = my解锁音频();
            if (!my上下文 || my上下文.state !== 'running') return;
            const my音色 = my配置.音色;
            const my此刻 = my上下文.currentTime;
            const my起音 = Math.min(my音色.起音, my音色.时长 * 0.8);
            function my发一音(my频, my扫到, my音时长, my起点) {
                const my振荡 = my上下文.createOscillator();
                const my音量 = my上下文.createGain();
                my振荡.type = my音色.波形;
                my振荡.frequency.setValueAtTime(my频, my起点);
                if (my扫到) my振荡.frequency.exponentialRampToValueAtTime(my扫到, my起点 + my音时长);
                my音量.gain.setValueAtTime(0.0001, my起点);
                my音量.gain.exponentialRampToValueAtTime(my音色.音量, my起点 + my起音);
                my音量.gain.exponentialRampToValueAtTime(0.0001, my起点 + my音时长);
                my振荡.connect(my音量);
                my音量.connect(my上下文.destination);
                my振荡.start(my起点);
                my振荡.stop(my起点 + my音时长 + 0.02);
            }
            for (let i = 0; i < my音色.响几次; i++) {
                const my倍 = Math.pow(my音色.升调, i);
                const my轮起点 = my此刻 + i * my音色.间隔;
                my发一音(my音色.起始频率 * my倍, my音色.终止频率 ? my音色.终止频率 * my倍 : 0, my音色.时长, my轮起点);
                if (my音色.第二音频率) {
                    my发一音(my音色.第二音频率 * my倍, 0, my音色.第二音时长, my轮起点 + my音色.第二音延迟);
                }
            }
        } catch (my错) { }
    }
    let my提示容器 = null;
    function my提示(my文字) {
        try {
            if (!my提示容器) {
                my提示容器 = document.createElement('div');
                my提示容器.style.cssText = [
                    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
                    'zIndex:2147483001', 'display:flex', 'flexDirection:column', 'alignItems:center',
                    'gap:6px', 'pointerEvents:none'
                ].join(';');
                document.body.appendChild(my提示容器);
            }
            const my条 = document.createElement('div');
            my条.style.cssText = [
                'padding:8px 18px', 'borderRadius:6px',
                'background:rgba(0,0,0,.82)', 'color:#fff',
                'font:14px/1.5 "Microsoft YaHei",sans-serif',
                'boxShadow:0 3px 12px rgba(0,0,0,.3)',
                'opacity:0', 'transition:opacity .25s'
            ].join(';');
            my条.textContent = my文字;
            my提示容器.appendChild(my条);
            setTimeout(function () { my条.style.opacity = '1'; }, 10);
            setTimeout(function () {
                my条.style.opacity = '0';
                setTimeout(function () { if (my条.parentNode) my条.parentNode.removeChild(my条); }, 300);
            }, my配置.提示显示毫秒);
        } catch (my错) { my记日志('显示提示出错', my错); }
    }
    function my冻结() {
        try { sessionStorage.setItem(my冻结键, String(Date.now() + my配置.冻结秒 * 1000)); } catch (my错) { }
    }
    function my解冻() {
        try { sessionStorage.removeItem(my冻结键); } catch (my错) { }
    }
    function my读我自己() {
        const my工号框 = my取元素('input[name=glo_curr_staffid]');
        const my简称框 = my取元素('input[name=glo_curr_short_name]');
        return {
            工号: my工号框 ? String(my工号框.value || '').trim() : '',
            简称: my简称框 ? String(my简称框.value || '').trim() : ''
        };
    }
    function my找空的() {
        const my结果 = [];
        my取元素们('tr.team_row').forEach(function (my行) {
            const my值 = String(my行.getAttribute('attr-jobhandler') || '').trim();
            if (my值 && my值 !== '0') return;
            const my格子 = my行.querySelector('td.est_td[attr-type=job_handler]');
            if (!my格子) return;
            my结果.push({ 行: my行, 格子: my格子, 编号: String(my行.getAttribute('attr-id') || '') });
        });
        return my结果;
    }
    function my弹窗已开() {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return false;
        if (my弹窗.classList.contains('in')) return true;
        const my显示 = my弹窗.style.display;
        return !!my显示 && my显示 !== 'none';
    }
    function my关弹窗() {
        try {
            const my弹窗 = my取元素('#myEstModal');
            if (!my弹窗 || !my弹窗已开()) return;
            const my关闭钮 = my弹窗.querySelector('.close');
            if (my关闭钮) { my关闭钮.click(); return; }
            if (window.jQuery) { window.jQuery(my弹窗).modal('hide'); return; }
            my弹窗.style.display = 'none';
        } catch (my错) { my记日志('关弹窗时出错', my错); }
    }
    function my填自己(my工号, my简称) {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return false;
        const my下拉 = my弹窗.querySelector('select[name=job_handler]');
        if (!my下拉) return false;
        for (let i = 0; i < my下拉.options.length; i++) {
            if (my下拉.options[i].value === my工号) { my下拉.options[i].selected = true; }
        }
        try { my下拉.dispatchEvent(new Event('change', { bubbles: true })); } catch (my错) { }
        const my名框 = my弹窗.querySelector('input[name=job_handler_name]');
        if (my名框 && String(my名框.value || '').trim() !== my简称) my名框.value = my简称;
        return true;
    }
    function my处理一条(my项, my我, my完成) {
        if (!document.hasFocus()) my冻结();
        try {
            my项.格子.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        } catch (my错) {
            my记日志('双击失败', my项.编号, my错);
            my完成();
            return;
        }
        setTimeout(function () {
            try {
                const my弹窗 = my取元素('#myEstModal');
                const my编号框 = my弹窗 ? my弹窗.querySelector('input[name=id]') : null;
                if (!my编号框 || String(my编号框.value) !== my项.编号) { my关弹窗(); my完成(); return; }
                const my保存钮 = my弹窗.querySelector('.JS_est_save');
                if (!my保存钮) { my关弹窗(); my完成(); return; }
                if (my保存钮.disabled) { my关弹窗(); my完成(); return; }
                if (!my填自己(my我.工号, my我.简称)) { my关弹窗(); my完成(); return; }
                my记日志('填 Job Handler：' + my项.编号 + ' → ' + my我.简称);
                my保存钮.click();
                my等待(function () { return !my弹窗已开(); }, my配置.等关闭毫秒, function () {
                    my关弹窗();
                    my完成(true);
                });
            } catch (my错) {
                my记日志('处理 ' + my项.编号 + ' 时出错', my错);
                my关弹窗();
                my完成();
            }
        }, my配置.等弹窗毫秒);
    }
    function my跑一轮(my是自动) {
        if (my忙着) return;
        const my我 = my读我自己();
        if (!my我.工号) { my记日志('读不到登录者的工号，这一轮算了'); return; }
        const my空们 = my找空的().slice(0, my配置.一轮最多条);
        if (my空们.length === 0) return;
        my忙着 = true;
        let my序号 = 0;
        (function my下一条() {
            if (my序号 >= my空们.length) { my忙着 = false; my解冻(); return; }
            const my项 = my空们[my序号];
            my序号++;
            if (!my项.行.isConnected) { setTimeout(my下一条, my配置.条间停顿毫秒); return; }
            my处理一条(my项, my我, function (my成功) {
                if (my成功) {
                    my提示('✓ 已填 Job Handler：' + my项.编号 + ' → ' + my我.简称);
                    if (my是自动) my响一声();
                }
                if (my是自动 && document.hasFocus()) {
                    my忙着 = false;
                    my解冻();
                    my记日志('切回前台，本条处理完就停');
                    return;
                }
                setTimeout(my下一条, my配置.条间停顿毫秒);
            });
        })();
    }
    function my造元素(my标签, my样式, my文字) {
        const my节点 = document.createElement(my标签);
        if (my样式) { for (const my样式名 in my样式) my节点.style[my样式名] = my样式[my样式名]; }
        if (my文字 != null) my节点.textContent = my文字;
        return my节点;
    }
    function my造按钮(my按钮字, my底色, my点击时) {
        const my按钮 = my造元素('button', {
            width: '100%', padding: '5px 10px', marginTop: '5px', cursor: 'pointer',
            border: '1px solid ' + my底色, borderRadius: '6px',
            background: my底色, color: '#fff', font: '13px/1.4 "Microsoft YaHei", sans-serif'
        }, my按钮字);
        my按钮.type = 'button';
        my按钮.addEventListener('click', my点击时);
        return my按钮;
    }
    function my开着() { return my读存储(my存储键.开关, '0') === '1'; }
    let my面板 = null;
    function my建面板() {
        const my面板盒 = my造元素('div', {
            position: 'fixed', right: '16px', bottom: '16px',
            zIndex: '2147483000', width: '190px', background: '#ededed', color: '#000000',
            border: '1px solid #c9d1d9', borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0,0,0,.2)',
            font: '13px/1.7 "Microsoft YaHei", sans-serif', userSelect: 'none',
            padding: '8px 10px'
        });
        my面板盒.appendChild(my造元素('div', {
            background: '#1a73e8', color: '#fff', margin: '-8px -10px 6px',
            padding: '4px 10px', fontWeight: 'bold'
        }, '自动填 Job Handler'));
        const my开关钮 = my造按钮('', '#1a73e8', function () {
            const my新值 = my开着() ? '0' : '1';
            my写存储(my存储键.开关, my新值);
            my刷新开关钮();
            my记日志('自动填写：' + (my新值 === '1' ? '开' : '关'));
        });
        const my一键钮 = my造按钮('一键填写', '#0f9d58', function () { my跑一轮(false); });
        my面板盒.appendChild(my开关钮);
        my面板盒.appendChild(my一键钮);
        function my刷新开关钮() {
            const my开 = my开着();
            my开关钮.textContent = '自动填写：' + (my开 ? '开' : '关');
            my开关钮.style.background = my开 ? '#1a73e8' : '#9e9e9e';
            my开关钮.style.borderColor = my开 ? '#1a73e8' : '#9e9e9e';
        }
        my刷新开关钮();
        return { 面板盒: my面板盒, 刷新开关钮: my刷新开关钮 };
    }
    function my挂快捷键() {
        document.addEventListener('keydown', function (my按键事件) {
            if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
            if (my按键事件.code !== 'KeyJ') return;
            const my焦点元素 = my按键事件.target;
            const my标签名 = my焦点元素 ? my焦点元素.tagName : '';
            if (my标签名 === 'INPUT' || my标签名 === 'SELECT' || my标签名 === 'TEXTAREA') return;
            my按键事件.preventDefault();
            my跑一轮(false);
        }, true);
    }
    function my启动() {
        my面板 = my建面板();
        document.body.appendChild(my面板.面板盒);
        my挂快捷键();
        setInterval(function () {
            if (!my开着()) return;
            if (!my看工作开着()) return;
            if (document.hasFocus()) return;
            my跑一轮(true);
        }, my配置.轮询毫秒);
        my记日志('已启动', { 自动填写: my开着() ? '开' : '关', 看工作: my看工作开着() ? '开' : '关', 一轮最多: my配置.一轮最多条, 冻结秒: my配置.冻结秒 });
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', my启动);
    } else {
        my启动();
    }
})();
(function () {
    'use strict';
    if (location.pathname.indexOf('/Portal/task/teamdtpList') !== 0) return;
    const my配置 = {
        高亮颜色: 'rgb(216, 236, 245)',
        提前小时: 1,
        封顶时刻: '23:59',
        上班开始分钟: 7 * 60,
        最大工时分钟: 12 * 60,
        跨天判断点分钟: 30,
        等弹窗毫秒: 1000,
        等关闭毫秒: 8000,
        冻结秒: 20,
        划过记忆毫秒: 3000,
        点完存再点Stamper: true,
        预填但不保存: false
    };
    const my冻结键 = 'oisw_freezeUntil';
    let my忙着 = false;
    function my取元素(my选择器, my根) { return (my根 || document).querySelector(my选择器); }
    function my取元素们(my选择器, my根) { return Array.prototype.slice.call((my根 || document).querySelectorAll(my选择器)); }
    function my记日志() {
        try { console.log.apply(console, ['[一键填行]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    function my补零(my数) { return (my数 < 10 ? '0' : '') + my数; }
    function my取日期文本(my日期) {
        return my日期.getFullYear() + '-' + my补零(my日期.getMonth() + 1) + '-' + my补零(my日期.getDate());
    }
    function my冻结() {
        try { sessionStorage.setItem(my冻结键, String(Date.now() + my配置.冻结秒 * 1000)); } catch (my错) { }
    }
    function my解冻() {
        try { sessionStorage.removeItem(my冻结键); } catch (my错) { }
    }
    function my读我自己() {
        const my工号框 = my取元素('input[name=glo_curr_staffid]');
        const my简称框 = my取元素('input[name=glo_curr_short_name]');
        return {
            工号: my工号框 ? String(my工号框.value || '').trim() : '',
            简称: my简称框 ? String(my简称框.value || '').trim() : ''
        };
    }
    let my最后划过 = null;
    function my记住划过的行() {
        document.addEventListener('mouseover', function (my事件) {
            const my目标 = my事件.target;
            if (!my目标 || !my目标.closest) { my最后划过 = null; return; }
            const my行 = my目标.closest('.fixed_table tbody tr');
            my最后划过 = (my行 && my行.classList.contains('team_row'))
                ? { 行: my行, 时刻: Date.now() }
                : null;
        }, true);
    }
    function my找当前行() {
        const my悬停 = my取元素们('.fixed_table tbody tr.team_row:hover');
        if (my悬停.length) return my悬停[0];
        const my按色 = my取元素们('.fixed_table tbody tr.team_row').filter(function (my行) {
            return my行.style && my行.style.backgroundColor === my配置.高亮颜色;
        });
        if (my按色.length) return my按色[0];
        if (my最后划过 && (Date.now() - my最后划过.时刻) < my配置.划过记忆毫秒 && my最后划过.行.isConnected) {
            return my最后划过.行;
        }
        return null;
    }
    function my解析时长(my文本) {
        const my配 = /^(\d+(?:\.\d+)?)\s*(mins?|hrs?)$/i.exec(String(my文本 || '').trim());
        if (!my配) return null;
        const my数 = Number(my配[1]);
        if (!isFinite(my数) || my数 <= 0) return null;
        return Math.round(my数 * (/^hr/i.test(my配[2]) ? 60 : 1));
    }
    function my格式化时长(my分) {
        if (my分 < 60) return my分 + ' mins';
        if (my分 === 60) return '1 hr';
        const my时 = my分 / 60;
        return (Number.isInteger(my时) ? my时 : my时.toFixed(1)) + ' hrs';
    }
    function my时刻文本(my总分钟) {
        return my补零(Math.floor(my总分钟 / 60)) + ':' + my补零(my总分钟 % 60);
    }
    function my算上班间隔(my现在, my目标日文本, my目标分) {
        const my今天 = my取日期文本(my现在);
        if (my目标日文本 < my今天) return 0;
        const my现在分 = my现在.getHours() * 60 + my现在.getMinutes();
        if (my目标日文本 === my今天) return Math.max(0, my目标分 - my现在分);
        let my总 = 24 * 60 - my现在分;
        const my日 = new Date(my现在.getFullYear(), my现在.getMonth(), my现在.getDate());
        my日.setDate(my日.getDate() + 1);
        while (my取日期文本(my日) < my目标日文本) {
            my总 += 24 * 60 - my配置.上班开始分钟;
            my日.setDate(my日.getDate() + 1);
        }
        my总 += Math.max(0, Math.min(my目标分, 24 * 60) - my配置.上班开始分钟);
        return my总;
    }
    function my算工时(my弹窗, my行) {
        const my日期框 = my弹窗.querySelector('input[name=reply_time]');
        const my时间框 = my弹窗.querySelector('input[name=reply_time_min]');
        const my日期值 = my日期框 ? String(my日期框.value || '').trim() : '';
        const my时间值 = my时间框 ? String(my时间框.value || '').trim() : '';
        const my是1Today = String(my行.getAttribute('attr-taskcate') || '').trim() === '1';
        const my默认 = my是1Today ? '20 mins' : '30 mins';
        const my配 = /^(\d{1,2})[:：](\d{2})$/.exec(my时间值);
        if (!my配 || Number(my配[1]) > 23 || Number(my配[2]) > 59) return my默认;
        const my现在 = new Date();
        const my间隔 = my算上班间隔(my现在, my日期值 || my取日期文本(my现在),
            Number(my配[1]) * 60 + Number(my配[2]));
        if (my间隔 <= 0) return my默认;
        const my档 = my间隔 >= 60 ? 30 : 15;
        const my分 = Math.floor(my间隔 / my档) * my档;
        if (my分 <= 0) return my默认;
        return my格式化时长(Math.min(my分, my配置.最大工时分钟));
    }
    function my算回复时间() {
        const my现在 = new Date();
        const my目标 = new Date(my现在.getTime() + my配置.提前小时 * 3600 * 1000);
        my目标.setSeconds(0, 0);
        const my分 = my目标.getMinutes();
        if (my分 > 0 && my分 < 30) {
            my目标.setMinutes(30);
        } else if (my分 > 30) {
            my目标.setMinutes(0);
            my目标.setHours(my目标.getHours() + 1);
        }
        const my今天 = my取日期文本(my现在);
        let my日期 = my取日期文本(my目标);
        let my时刻 = my补零(my目标.getHours()) + ':' + my补零(my目标.getMinutes());
        if (my日期 !== my今天) {
            my日期 = my今天;
            my时刻 = my配置.封顶时刻;
        }
        return { 日期: my日期, 时间: my时刻 };
    }
    function my算顺延时间() {
        const my现在 = new Date();
        const my总分钟 = my现在.getHours() * 60 + my现在.getMinutes() + 30;
        const my向上 = Math.ceil(my总分钟 / 15) * 15;
        if (my向上 >= 24 * 60) return my配置.封顶时刻;
        return my补零(Math.floor(my向上 / 60)) + ':' + my补零(my向上 % 60);
    }
    function my弹窗已开() {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return false;
        if (my弹窗.classList.contains('in')) return true;
        const my显示 = my弹窗.style.display;
        return !!my显示 && my显示 !== 'none';
    }
    function my关弹窗() {
        try {
            const my弹窗 = my取元素('#myEstModal');
            if (!my弹窗 || !my弹窗已开()) return;
            const my关闭钮 = my弹窗.querySelector('.close');
            if (my关闭钮) { my关闭钮.click(); return; }
            if (window.jQuery) { window.jQuery(my弹窗).modal('hide'); return; }
            my弹窗.style.display = 'none';
        } catch (my错) { my记日志('关弹窗时出错', my错); }
    }
    function my复位附带字段(my行) {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return;
        const my框 = my弹窗.querySelector('input[name=est_man_min]');
        const my原值 = String(my行.getAttribute('attr-estmanmin') || '').trim();
        if (my框) my框.value = my原值 || my算工时(my弹窗, my行);
        const my工时 = my框 ? String(my框.value || '').trim() : '';
        const my部件 = my框 && window.jQuery ? window.jQuery(my框).data('ui-autocomplete') : null;
        if (my工时 && my部件 && typeof my部件.options.select === 'function') {
            let my项 = null;
            try {
                const my请求 = new XMLHttpRequest();
                my请求.open('GET', '/Portal/search/getoptionlist?type=estmanmin&term=' + encodeURIComponent(my工时), false);
                my请求.send(null);
                if (my请求.status === 200) {
                    const my列表 = JSON.parse(my请求.responseText);
                    for (let i = 0; i < my列表.length; i++) {
                        if (my列表[i].value === my工时 || my列表[i].label === my工时) { my项 = my列表[i]; break; }
                    }
                }
            } catch (my错) { my记日志('查工时联动失败', my错); }
            if (my项 && my项.data) {
                my部件.options.select.call(my框, {}, { item: my项 });
                my记日志('已触发工时联动：' + my工时 + ' → Sub-Cate=' + my项.data.est_sub_cate_id);
            } else {
                my记日志('工时联动没找到对应项：' + my工时);
            }
        }
    }
    function my填自己(my工号, my简称) {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return false;
        const my下拉 = my弹窗.querySelector('select[name=job_handler]');
        if (!my下拉) return false;
        let my有我 = false;
        for (let i = 0; i < my下拉.options.length; i++) {
            if (my下拉.options[i].value === my工号) { my下拉.options[i].selected = true; my有我 = true; }
        }
        if (!my有我) return false;
        try { my下拉.dispatchEvent(new Event('change', { bubbles: true })); } catch (my错) { }
        const my名框 = my弹窗.querySelector('input[name=job_handler_name]');
        if (my名框 && String(my名框.value || '').trim() !== my简称) my名框.value = my简称;
        return true;
    }
    function my写回复时间(my行) {
        const my弹窗 = my取元素('#myEstModal');
        if (!my弹窗) return;
        const my日期框 = my弹窗.querySelector('input[name=reply_time]');
        const my时间框 = my弹窗.querySelector('input[name=reply_time_min]');
        const my日期值 = my日期框 ? String(my日期框.value || '').trim() : '';
        const my时间值 = my时间框 ? String(my时间框.value || '').trim() : '';
        const my现在 = new Date();
        const my今天 = my取日期文本(my现在);
        if (my时间值) {
            const my配 = /^(\d{1,2})[:：](\d{2})$/.exec(my时间值);
            const my合法 = !!my配 && Number(my配[1]) <= 23 && Number(my配[2]) <= 59;
            const my目标分 = my合法 ? Number(my配[1]) * 60 + Number(my配[2]) : -1;
            const my目标日 = my日期值 || my今天;
            const my当前分钟 = my现在.getHours() * 60 + my现在.getMinutes();
            const my过期 = my合法 && (my目标日 < my今天
                || (my目标日 === my今天 && my目标分 <= my当前分钟));
            if (my过期 && my时间框) {
                const my顺延 = my算顺延时间();
                if (my日期框) my日期框.value = my今天;
                my时间框.value = my顺延;
                my记日志('Reply Time ' + my日期值 + ' ' + my时间值 + ' 已过，顺延成 ' + my今天 + ' ' + my顺延);
                return;
            }
            my记日志('Reply Time 页面已经填了，原样保留：' + my日期值 + ' ' + my时间值);
            return;
        }
        const my工时框 = my弹窗.querySelector('input[name=est_man_min]');
        const myD = my解析时长(my工时框 ? my工时框.value : '');
        if (myD === null) {
            const my算出 = my算回复时间();
            if (my日期框) my日期框.value = my算出.日期;
            if (my时间框) my时间框.value = my算出.时间;
            my记日志('Est. Man Min 读不懂，按旧算法写 ' + my算出.日期 + ' ' + my算出.时间);
            return;
        }
        const my当前分钟 = my现在.getHours() * 60 + my现在.getMinutes();
        const myT0 = my当前分钟 + myD;
        const my档 = myD >= 60 ? 30 : 15;
        const my判断点 = 24 * 60 + my配置.跨天判断点分钟;
        if (myT0 <= my判断点) {
            if (my日期框) my日期框.value = my今天;
            let my写入;
            if (myT0 < 24 * 60) {
                const my向上 = Math.ceil(myT0 / my档) * my档;
                my写入 = my向上 >= 24 * 60 ? my配置.封顶时刻 : my时刻文本(my向上);
            } else {
                my写入 = my配置.封顶时刻;
            }
            if (my时间框) my时间框.value = my写入;
            my记日志('Reply Time 本来是空的，写成 ' + my今天 + ' ' + my写入);
            return;
        }
        const my今天剩 = 24 * 60 - my当前分钟;
        const my次日分 = my配置.上班开始分钟 + (myD - my今天剩);
        const my向上 = Math.ceil(my次日分 / my档) * my档;
        const my次日 = new Date(my现在.getFullYear(), my现在.getMonth(), my现在.getDate());
        my次日.setDate(my次日.getDate() + 1);
        const my次日文本 = my取日期文本(my次日);
        const my时刻 = my向上 >= 24 * 60 ? my配置.封顶时刻 : my时刻文本(my向上);
        if (my日期框) my日期框.value = my次日文本;
        if (my时间框) my时间框.value = my时刻;
        my记日志('算出来超过次日 00:30，拆算后写成 ' + my次日文本 + ' ' + my时刻);
    }
    function my等待(my条件, my超时, my回调) {
        const my起始时刻 = Date.now();
        (function my轮询() {
            let my可以 = false;
            try { my可以 = !!my条件(); } catch (my错) { my可以 = false; }
            if (my可以) { my回调(true); return; }
            if (Date.now() - my起始时刻 > my超时) { my回调(false); return; }
            setTimeout(my轮询, 120);
        })();
    }
    function my按编号找行(my编号) {
        return my取元素('tr[attr-id="' + my编号 + '"]');
    }
    function my确认真是我(my编号, my工号) {
        const my行 = my按编号找行(my编号);
        if (!my行) return false;
        return String(my行.getAttribute('attr-jobhandler') || '').trim() === String(my工号);
    }
    function my点Stamper(my编号) {
        if (!my配置.点完存再点Stamper) return;
        const my行 = my按编号找行(my编号);
        if (!my行) { my记日志('找不到 ' + my编号 + ' 这一行，没法点 Stamper'); return; }
        const my钮们 = my取元素们('a[onclick*="/file/job/stamper/"]', my行);
        if (!my钮们.length) { my记日志('这一行没有 Stamper 按钮（状态可能不允许），跳过'); return; }
        const my钮 = my钮们[0];
        const my脚本 = String(my钮.getAttribute('onclick') || '');
        if (my脚本.indexOf('/file/job/stamper/' + my编号) < 0) {
            my记日志('Stamper 按钮上的编号不是这一行，为了不点错，跳过', my脚本);
            return;
        }
        my记日志('点 Stamper：' + my编号);
        my钮.click();
    }
    function my一键填行() {
        if (my忙着) { my记日志('上一次还没走完，先等等'); return; }
        if (my弹窗已开()) { my记日志('已经有弹窗开着（可能正在手工编辑），这次不动'); return; }
        const my行 = my找当前行();
        if (!my行) { my记日志('没找到高亮的工作条：把鼠标指到要改的那一行再按'); return; }
        const my我 = my读我自己();
        if (!my我.工号) { my记日志('读不到登录者的工号，这次不动'); return; }
        const my编号 = String(my行.getAttribute('attr-id') || '');
        const my格子 = my行.querySelector('td.est_td[attr-type=job_handler]');
        if (!my格子) { my记日志('这一行找不到 Job Handler 那一格', my编号); return; }
        my忙着 = true;
        my冻结();
        const my收尾 = function () {
            my忙着 = false;
            my解冻();
        };
        try {
            my格子.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        } catch (my错) {
            my记日志('双击失败', my编号, my错);
            my收尾();
            return;
        }
        setTimeout(function () {
            try {
                const my弹窗 = my取元素('#myEstModal');
                const my编号框 = my弹窗 ? my弹窗.querySelector('input[name=id]') : null;
                if (!my编号框 || String(my编号框.value) !== my编号) {
                    my记日志('弹窗对不上（弹窗=' + (my编号框 ? my编号框.value : '无') + ' 期望=' + my编号 + '），放弃');
                    my关弹窗(); my收尾(); return;
                }
                const my保存钮 = my弹窗.querySelector('.JS_est_save');
                if (!my保存钮) { my记日志('找不到 Save 按钮'); my关弹窗(); my收尾(); return; }
                if (my保存钮.disabled) { my记日志('这一行被锁住了（别人正在编辑），这次不动'); my关弹窗(); my收尾(); return; }
                my复位附带字段(my行);
                if (!my填自己(my我.工号, my我.简称)) {
                    my记日志('Job Handler 名单里没有我，放弃（多半是这一行的 Group 没把名单抓回来）');
                    my关弹窗(); my收尾(); return;
                }
                my写回复时间(my行);
                if (my配置.预填但不保存) {
                    my记日志('【验证模式】' + my编号 + ' 已填好，没点 Save。核对完自己点 Save 或 × 关掉。');
                    my收尾();
                    return;
                }
                my记日志('提交流程开始：' + my编号 + ' → ' + my我.简称);
                my保存钮.click();
                my等待(function () { return !my弹窗已开(); }, my配置.等关闭毫秒, function () {
                    const my没关 = my弹窗已开();
                    my关弹窗();
                    if (my没关) my记日志('等不到弹窗关闭，已强制关掉（可能没保存成功）');
                    else my记日志('弹窗已关闭');
                    if (!my没关 && my确认真是我(my编号, my我.工号)) my点Stamper(my编号);
                    else if (!my没关) my记日志('弹窗关了但这一行的 Job Handler 还不是我，不点 Stamper');
                    my收尾();
                });
            } catch (my错) {
                my记日志('处理 ' + my编号 + ' 时出错', my错);
                my关弹窗();
                my收尾();
            }
        }, my配置.等弹窗毫秒);
    }
    function my挂快捷键() {
        document.addEventListener('keydown', function (my按键事件) {
            if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
            if (my按键事件.code !== 'KeyZ') return;
            const my焦点元素 = my按键事件.target;
            const my标签名 = my焦点元素 ? my焦点元素.tagName : '';
            if (my标签名 === 'INPUT' || my标签名 === 'SELECT' || my标签名 === 'TEXTAREA') return;
            my按键事件.preventDefault();
            my一键填行();
        }, true);
    }
    function my启动() {
        my记住划过的行();
        my挂快捷键();
        my记日志('已启动：鼠标指到一行，按 Ctrl+Alt+Z');
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', my启动);
    } else {
        my启动();
    }
})();
(function () {
    'use strict';
    if (location.pathname.indexOf('/file/job/stamper') !== 0) return;
    const my配置 = {
        等下载钮毫秒: 3000,
        复制前等毫秒: 800
    };
    let my忙着 = false;
    function my取元素(my选择器, my根) { return (my根 || document).querySelector(my选择器); }
    function my取元素们(my选择器, my根) { return Array.prototype.slice.call((my根 || document).querySelectorAll(my选择器)); }
    function my记日志() {
        try { console.log.apply(console, ['[模块6]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    function my等待(my条件, my超时, my回调) {
        const my起始时刻 = Date.now();
        (function my轮询() {
            let my可以 = false;
            try { my可以 = !!my条件(); } catch (my错) { my可以 = false; }
            if (my可以) { my回调(true); return; }
            if (Date.now() - my起始时刻 > my超时) { my回调(false); return; }
            setTimeout(my轮询, 100);
        })();
    }
    let my提示容器 = null;
    function my提示(my文字) {
        try {
            if (!my提示容器) {
                my提示容器 = document.createElement('div');
                my提示容器.style.cssText = [
                    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
                    'zIndex:2147483001', 'display:flex', 'flexDirection:column', 'alignItems:center',
                    'gap:6px', 'pointerEvents:none'
                ].join(';');
                document.body.appendChild(my提示容器);
            }
            const my条 = document.createElement('div');
            my条.style.cssText = [
                'padding:8px 18px', 'borderRadius:6px',
                'background:rgba(0,0,0,.82)', 'color:#fff',
                'font:14px/1.5 "Microsoft YaHei",sans-serif',
                'boxShadow:0 3px 12px rgba(0,0,0,.3)',
                'opacity:0', 'transition:opacity .25s'
            ].join(';');
            my条.textContent = my文字;
            my提示容器.appendChild(my条);
            setTimeout(function () { my条.style.opacity = '1'; }, 10);
            setTimeout(function () {
                my条.style.opacity = '0';
                setTimeout(function () { if (my条.parentNode) my条.parentNode.removeChild(my条); }, 300);
            }, 5000);
        } catch (my错) { my记日志('显示提示出错', my错); }
    }
    function my找Stamper表() {
        const my表们 = my取元素们('table');
        for (let i = 0; i < my表们.length; i++) {
            const my表头 = my表们[i].querySelector('thead');
            if (my表头 && /Stamper\s*Number/i.test(my表头.textContent || '')) return my表们[i];
        }
        return null;
    }
    function my这行完成了吗(my行) {
        if (my行.querySelector('input.JS_assign_edit[value="Edit"]')) return true;
        const my状态格 = my行.querySelector('td[name^="stamper_status_"]');
        if (my状态格 && /\bEnd\b/i.test(my状态格.textContent || '')) return true;
        if (my行.querySelector('input.JS_self_starttime[value="Start"]')) return false;
        return false;
    }
    function my找待勾的框() {
        const my表 = my找Stamper表();
        if (!my表) return null;
        const my待勾 = [];
        let my未完成行数 = 0;
        let my可用框数 = 0;
        my取元素们('tbody tr', my表).forEach(function (my行) {
            if (my这行完成了吗(my行)) return;
            my未完成行数++;
            const my框们 = my取元素们('input.single_file_sets_id', my行).filter(function (my框) {
                return !my框.disabled;
            });
            if (!my框们.length) return;
            my可用框数 += my框们.length;
            my框们.forEach(function (my框) {
                if (!my框.checked) my待勾.push(my框);
            });
        });
        return { 待勾: my待勾, 未完成行数: my未完成行数, 可用框数: my可用框数 };
    }
    function my下载钮() {
        const my钮 = my取元素('.JS_download');
        if (!my钮) return null;
        let my显示 = my钮.style.display;
        if (!my显示) {
            try { my显示 = window.getComputedStyle(my钮).display; } catch (my错) { my显示 = ''; }
        }
        return (my显示 && my显示 !== 'none') ? my钮 : null;
    }
    function my点复制() {
        const my钮 = my取元素('button.copy-button');
        if (!my钮) { my记日志('找不到「复制」按钮'); return false; }
        const my路径框 = my取元素('span.copy_btn');
        my记日志('点「复制」按钮' + (my路径框 ? '，路径=' + String(my路径框.textContent || '').trim() : ''));
        try { my钮.click(); } catch (my错) { my记日志('点复制按钮出错', my错); return false; }
        return true;
    }
    function my一键下载() {
        if (my忙着) { my记日志('上一次还没走完，先等等'); return; }
        try {
            if (document.body && document.body.classList.contains('modal-open')) {
                my记日志('页面上有弹窗开着，这次不动');
                return;
            }
        } catch (my错) { }
        const my找到 = my找待勾的框();
        if (!my找到) { my记日志('找不到 Stamper List 表，这次不动'); return; }
        if (my找到.未完成行数 === 0) {
            my记日志('所有细分 Stamper 都是已完成状态，没有要处理的，这次不动');
            my提示('所有Stamper已处理，脚本跳过操作。');
            return;
        }
        if (my找到.可用框数 === 0) {
            my记日志('未完成的细分 Stamper 里没有可用的 Original File（都被禁用了），这次不动');
            my提示('未完成的那些都被锁住了，这次不动');
            return;
        }
        my忙着 = true;
        my找到.待勾.forEach(function (my框) {
            try { my框.click(); } catch (my错) { my记日志('勾选失败', my错); }
        });
        my记日志('新勾了 ' + my找到.待勾.length + ' 个 Original File（未完成的细分 Stamper '
            + my找到.未完成行数 + ' 个，可用框 ' + my找到.可用框数 + ' 个）');
        my提示('① 已勾选 ' + my找到.待勾.length + ' 个 Original File');
        my等待(function () { return !!my下载钮(); }, my配置.等下载钮毫秒, function () {
            const my钮 = my下载钮();
            if (!my钮) {
                my记日志('Download 按钮没有出现，放弃（不下载）');
                my提示('Download 按钮没出现，放弃');
                my忙着 = false;
                return;
            }
            my记日志('点 Download');
            try { my钮.click(); } catch (my错) { my记日志('点 Download 出错', my错); }
            my提示('② 已点击 Download，开始下载');
            setTimeout(function () {
                const my成了 = my点复制();
                my提示(my成了 ? '③ 已复制 InDesign 文件路径' : '③ 复制没成功，看 F12 的日志');
                my忙着 = false;
            }, my配置.复制前等毫秒);
        });
    }
    function my挂快捷键() {
        document.addEventListener('keydown', function (my按键事件) {
            if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
            if (my按键事件.code !== 'KeyZ') return;
            const my焦点元素 = my按键事件.target;
            const my标签名 = my焦点元素 ? my焦点元素.tagName : '';
            if (my标签名 === 'INPUT' || my标签名 === 'SELECT' || my标签名 === 'TEXTAREA') return;
            my按键事件.preventDefault();
            my一键下载();
        }, true);
    }
    function my启动() {
        my挂快捷键();
        my记日志('已启动：在这页按 Ctrl+Alt+Z，会下载还没产出 Output File 的细分 Stamper 的 Original File');
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', my启动);
    } else {
        my启动();
    }
})();
(async function () {
    'use strict';
    if (location.pathname.indexOf('/file/job/stamper') !== 0) return;
    const my配置 = {
        标记键: 'm7_pending',
        标记超时秒: 60,
        等按钮毫秒: 3000,
        等表格毫秒: 5000,
        防挂起毫秒: 8000,
        提示毫秒: 5000
    };
    function my记日志() {
        try { console.log.apply(console, ['[模块7]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    function my睡(my毫秒) { return new Promise(function (my完成) { setTimeout(my完成, my毫秒); }); }
    async function my等到(my条件, my超时毫秒, my说明) {
        const my起点 = Date.now();
        while (Date.now() - my起点 < my超时毫秒) {
            let my成了 = false;
            try { my成了 = !!my条件(); } catch (my错) { my成了 = false; }
            if (my成了) return true;
            await my睡(120);
        }
        my记日志('等不到：' + my说明);
        return false;
    }
    function my未完成框们() {
        return Array.prototype.slice.call(document.querySelectorAll('input.single_start_pause_id:not([disabled])'));
    }
    function my未完成行们() {
        const my表们 = Array.prototype.slice.call(document.querySelectorAll('table'));
        let my表 = null, my起列 = -1, my止列 = -1;
        for (let i = 0; i < my表们.length; i++) {
            const my头 = my表们[i].querySelector('thead');
            if (!my头 || !/Stamper\s*Number/i.test(my头.textContent || '')) continue;
            my表 = my表们[i];
            const my头格们 = my头.querySelectorAll('th');
            for (let j = 0; j < my头格们.length; j++) {
                const my字 = String(my头格们[j].textContent || '').trim();
                if (my字 === 'Start Time') my起列 = j;
                if (my字 === 'End Time') my止列 = j;
            }
            break;
        }
        if (!my表 || my起列 < 0 || my止列 < 0) { my记日志('找不到 Start Time / End Time 列'); return []; }
        const my结果 = [];
        Array.prototype.slice.call(my表.querySelectorAll('tbody tr')).forEach(function (my行) {
            const my框 = my行.querySelector('input.single_start_pause_id:not([disabled])');
            if (!my框) return;
            const my格们 = my行.children;
            my结果.push({
                框: my框,
                起时: my格们[my起列] ? String(my格们[my起列].textContent || '').trim() : '',
                止时: my格们[my止列] ? String(my格们[my止列].textContent || '').trim() : ''
            });
        });
        return my结果;
    }
    let my提示容器 = null;
    function my提示(my文字) {
        try {
            if (!my提示容器) {
                my提示容器 = document.createElement('div');
                my提示容器.style.cssText = [
                    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
                    'zIndex:2147483001', 'display:flex', 'flexDirection:column', 'alignItems:center',
                    'gap:6px', 'pointerEvents:none'
                ].join(';');
                document.body.appendChild(my提示容器);
            }
            const my条 = document.createElement('div');
            my条.style.cssText = [
                'padding:8px 18px', 'borderRadius:6px',
                'background:rgba(0,0,0,.82)', 'color:#fff',
                'font:14px/1.5 "Microsoft YaHei",sans-serif',
                'boxShadow:0 3px 12px rgba(0,0,0,.3)',
                'opacity:0', 'transition:opacity .25s'
            ].join(';');
            my条.textContent = my文字;
            my提示容器.appendChild(my条);
            setTimeout(function () { my条.style.opacity = '1'; }, 10);
            setTimeout(function () {
                my条.style.opacity = '0';
                setTimeout(function () { if (my条.parentNode) my条.parentNode.removeChild(my条); }, 300);
            }, my配置.提示毫秒);
        } catch (my错) { my记日志('显示提示出错', my错); }
    }
    function my按钮可见(my选择器) {
        const my钮 = document.querySelector(my选择器);
        return !!my钮 && window.getComputedStyle(my钮).display !== 'none';
    }
    function my读标记() {
        try {
            const my原 = sessionStorage.getItem(my配置.标记键);
            if (!my原) return null;
            const my值 = JSON.parse(my原);
            if (!my值 || my值.阶段 !== 'pause') return null;
            if (!my值.时刻 || Date.now() - my值.时刻 > my配置.标记超时秒 * 1000) return null;
            return my值;
        } catch (my错) { return null; }
    }
    function my写标记(my总数) {
        try { sessionStorage.setItem(my配置.标记键, JSON.stringify({ 阶段: 'pause', 时刻: Date.now(), 总数: my总数 })); } catch (my错) { }
    }
    function my清标记() {
        try { sessionStorage.removeItem(my配置.标记键); } catch (my错) { }
    }
    function my勾框们(my全体, my要勾的) {
        my全体.forEach(function (my框) {
            const my该勾 = my要勾的.indexOf(my框) >= 0;
            if (my该勾 && !my框.checked) my框.click();
            if (!my该勾 && my框.checked) my框.click();
        });
    }
    const my续跑 = my读标记();
    if (my续跑) {
        my清标记();
        my记日志('上一轮 All Start 已完成，自动续跑 All Pause');
        const my表格好了 = await my等到(function () { return my未完成框们().length > 0; }, my配置.等表格毫秒, 'Stamper List 表格');
        if (my表格好了) {
            const my行们 = my未完成行们();
            const my最下 = my行们.length ? my行们[my行们.length - 1] : null;
            const my待暂停 = my行们.filter(function (my行) { return !my行.止时 && my行 !== my最下; });
            if (my待暂停.length) {
                my勾框们(my行们.map(function (my行) { return my行.框; }), my待暂停.map(function (my行) { return my行.框; }));
                my提示('③ 刷新后已勾选 ' + my待暂停.length + ' 条未 Pause 的 Stamper');
                const my按钮好了 = await my等到(function () { return my按钮可见('.JS_all_pause'); }, my配置.等按钮毫秒, 'All Pause 按钮');
                if (my按钮好了) {
                    my记日志('点 All Pause：勾 ' + my待暂停.length + ' 条，留最下面一条 ' + my最下.框.getAttribute('attr-id') + ' 保持 Start');
                    my提示('④ 已点击 All Pause，只留最下面一条保持 Start');
                    document.querySelector('.JS_all_pause').click();
                }
            } else {
                my记日志('没有需要 Pause 的 Stamper，跳过');
                my提示('没有需要 Pause 的 Stamper，脚本跳过操作。');
            }
        }
    } else {
        my清标记();
    }
    let my忙着 = false;
    document.addEventListener('keydown', async function (my按键事件) {
        if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
        if (my按键事件.code !== 'KeyS') return;
        const my焦点 = my按键事件.target;
        const my标签 = my焦点 ? my焦点.tagName : '';
        if (my标签 === 'INPUT' || my标签 === 'SELECT' || my标签 === 'TEXTAREA') return;
        my按键事件.preventDefault();
        if (my忙着) { my记日志('上一次还没走完，先等等'); return; }
        const my行们 = my未完成行们();
        const my待开 = my行们.filter(function (my行) { return !my行.起时; });
        if (!my待开.length) {
            my记日志('没有「未完成且 Start Time 为空」的新 Stamper，这次不动');
            my提示('没有新入的 Stamper，脚本跳过操作。');
            return;
        }
        my忙着 = true;
        setTimeout(function () { my忙着 = false; }, my配置.防挂起毫秒);
        my勾框们(my行们.map(function (my行) { return my行.框; }), my待开.map(function (my行) { return my行.框; }));
        my提示('① 已勾选 ' + my待开.length + ' 条未开始的 Stamper');
        const my按钮好了 = await my等到(function () { return my按钮可见('.JS_all_start'); }, my配置.等按钮毫秒, 'All Start 按钮');
        if (!my按钮好了) { my忙着 = false; return; }
        my写标记(my待开.length);
        my记日志('点 All Start：' + my待开.length + ' 条未开始，刷新后自动续跑 All Pause');
        my提示('② 已点击 All Start，等待网页刷新');
        document.querySelector('.JS_all_start').click();
    }, true);
    my记日志('已启动：在这页按 Ctrl+Alt+S');
})();
(async function () {
    'use strict';
    if (location.pathname.indexOf('/file/job/stamper') !== 0) return;
    const my配置 = {
        等按钮毫秒: 3000,
        轮询毫秒: 120,
        提示毫秒: 5000,
        防挂起毫秒: 1000
    };
    function my记日志() {
        try { console.log.apply(console, ['[模块8]'].concat(Array.prototype.slice.call(arguments))); } catch (my错) { }
    }
    let my提示容器 = null;
    function my提示(my文字) {
        try {
            if (!my提示容器) {
                my提示容器 = document.createElement('div');
                my提示容器.style.cssText = [
                    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
                    'zIndex:2147483001', 'display:flex', 'flexDirection:column', 'alignItems:center',
                    'gap:6px', 'pointerEvents:none'
                ].join(';');
                document.body.appendChild(my提示容器);
            }
            const my条 = document.createElement('div');
            my条.style.cssText = [
                'padding:8px 18px', 'borderRadius:6px',
                'background:rgba(0,0,0,.82)', 'color:#fff',
                'font:14px/1.5 "Microsoft YaHei",sans-serif',
                'boxShadow:0 3px 12px rgba(0,0,0,.3)',
                'opacity:0', 'transition:opacity .25s'
            ].join(';');
            my条.textContent = my文字;
            my提示容器.appendChild(my条);
            setTimeout(function () { my条.style.opacity = '1'; }, 10);
            setTimeout(function () {
                my条.style.opacity = '0';
                setTimeout(function () { if (my条.parentNode) my条.parentNode.removeChild(my条); }, 300);
            }, my配置.提示毫秒);
        } catch (my错) { my记日志('显示提示出错', my错); }
    }
    let my忙着 = false;
    document.addEventListener('keydown', async function (my按键事件) {
        if (!my按键事件.ctrlKey || !my按键事件.altKey) return;
        if (my按键事件.code !== 'KeyA') return;
        const my焦点 = my按键事件.target;
        const my标签 = my焦点 ? my焦点.tagName : '';
        if (my标签 === 'INPUT' || my标签 === 'SELECT' || my标签 === 'TEXTAREA') return;
        my按键事件.preventDefault();
        if (my忙着) { my记日志('上一次还没走完，先等等'); return; }
        const my上传弹窗 = document.querySelector('#myUploadModal');
        const my上传钮 = my上传弹窗 ? my上传弹窗.querySelector('input.JS_upload_btn') : null;
        if (my上传弹窗 && my上传钮
            && (my上传弹窗.classList.contains('in') || my上传弹窗.style.display === 'block')) {
            my上传钮.click();
            my提示('已点击 Upload');
            my记日志('上传弹窗已开，点了 Upload');
            return;
        }
        const my行框们 = document.querySelectorAll('input.file_sets_id[type="checkbox"]');
        const my全选框 = document.querySelector('input.JS_selected_all[attr-item="file_sets_id"]');
        if (!my行框们.length || !my全选框) {
            my记日志('没有未完成的 Stamper，这次不动');
            my提示('没有未完成的 Stamper，跳过');
            return;
        }
        my忙着 = true;
        setTimeout(function () { my忙着 = false; }, my配置.防挂起毫秒);
        if (!my全选框.checked) my全选框.click();
        my提示('已勾选全部未完成 Stamper');
        const my起点 = Date.now();
        let my按钮好了 = false;
        while (Date.now() - my起点 < my配置.等按钮毫秒) {
            const my钮 = document.querySelector('.JS_end_upload');
            if (my钮 && window.getComputedStyle(my钮).display !== 'none') { my按钮好了 = true; break; }
            await new Promise(function (my完成) { setTimeout(my完成, my配置.轮询毫秒); });
        }
        if (!my按钮好了) {
            my记日志('等不到：End and Upload 按钮');
            my提示('End and Upload 没出现，跳过');
            my忙着 = false;
            return;
        }
        document.querySelector('.JS_end_upload').click();
        my提示('已点击 End and Upload');
        my记日志('已点 End and Upload，停在上传弹窗，等人工拉 PDF 进去');
    }, true);
    my记日志('已启动：在这页按 Ctrl+Alt+A');
})();
(function () {
    'use strict';
    if (location.pathname.indexOf('/Portal/task/teamdtpList') !== 0) return;
    const my配置 = {
        高亮颜色: 'rgb(216, 236, 245)',
        提示毫秒: 5000,
        显示延时毫秒: 500
    };
    function my记日志() {
        try { console.log('[模块9]', Array.prototype.slice.call(arguments).join(' ')); } catch (my错) { }
    }
    let my提示容器 = null;
    function my提示(my文字) {
        try {
            if (!my提示容器) {
                my提示容器 = document.createElement('div');
                my提示容器.style.cssText = [
                    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
                    'zIndex:2147483001', 'display:flex', 'flexDirection:column', 'alignItems:center',
                    'gap:6px', 'pointerEvents:none'
                ].join(';');
                document.body.appendChild(my提示容器);
            }
            const my条 = document.createElement('div');
            my条.style.cssText = [
                'padding:8px 18px', 'borderRadius:6px',
                'background:rgba(0,0,0,.82)', 'color:#fff',
                'font:14px/1.5 "Microsoft YaHei",sans-serif',
                'boxShadow:0 3px 12px rgba(0,0,0,.3)',
                'opacity:0', 'transition:opacity .25s'
            ].join(';');
            my条.textContent = my文字;
            my提示容器.appendChild(my条);
            setTimeout(function () { my条.style.opacity = '1'; }, 10);
            setTimeout(function () {
                my条.style.opacity = '0';
                setTimeout(function () { if (my条.parentNode) my条.parentNode.removeChild(my条); }, 300);
            }, my配置.提示毫秒);
        } catch (my错) { my记日志('显示提示出错', my错); }
    }
    function my读行信息(my行) {
        if (!my行) return null;
        const my格们 = my行.querySelectorAll('td');
        const my任务号 = String(my行.getAttribute('attr-taskno') || '').trim();
        const my组别格 = my格们[2];
        const my组别 = my组别格 ? String(my组别格.textContent || '').replace(/\s+/g, ' ').trim() : '';
        const my工作名 = String(my行.getAttribute('attr-jobname') || '').trim();
        if (!my任务号 && !my工作名) return null;
        return my任务号 + '\n' + my组别 + '\n' + my工作名 + '\n';
    }
    async function my写剪贴板(my文本) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(my文本);
                return true;
            } catch (my错) { my记日志('clipboard API 失败，降级 execCommand', my错); }
        }
        try {
            const my临 = document.createElement('textarea');
            my临.value = my文本;
            my临.style.cssText = 'position:fixed;left:-9999px;top:0';
            document.body.appendChild(my临);
            my临.focus();
            my临.select();
            const my成 = document.execCommand('copy');
            document.body.removeChild(my临);
            return !!my成;
        } catch (my错) {
            my记日志('execCommand 也失败', my错);
            return false;
        }
    }
    function my执行复制(my行, my来源) {
        const my文本 = my读行信息(my行);
        if (!my文本) { my记日志(my来源 + '：这一行没有可复制的三列'); return; }
        my写剪贴板(my文本).then(function (my成) {
            if (my成) {
                my提示('已复制分配信息');
                my记日志(my来源 + '：已复制 ' + my文本.replace(/\n/g, ' | '));
            } else {
                my提示('复制失败，看 F12 日志');
                my记日志(my来源 + '：复制失败');
            }
        });
    }
    const my按钮 = document.createElement('button');
    my按钮.textContent = '复制分配信息';
    my按钮.style.cssText = [
        'position:fixed', 'display:none', 'zIndex:2147483002',
        'padding:5px 10px', 'border:none', 'borderRadius:4px',
        'background:#337ab7', 'color:#fff',
        'font:12px/1.4 "Microsoft YaHei",sans-serif',
        'cursor:pointer', 'boxShadow:0 2px 8px rgba(0,0,0,.3)'
    ].join(';');
    document.body.appendChild(my按钮);
    let my当前行 = null;
    let my显示定时器 = null;
    let my鼠标X = 0;
    let my鼠标Y = 0;
    document.addEventListener('mousemove', function (my事件) {
        my鼠标X = my事件.clientX;
        my鼠标Y = my事件.clientY;
    }, true);
    function my贴到行左下角(my行) {
        if (!my行) return;
        const my矩 = my行.getBoundingClientRect();
        my按钮.style.display = 'block';
        my按钮.style.left = my矩.left + 'px';
        my按钮.style.top = (my矩.bottom - my按钮.offsetHeight) + 'px';
    }
    window.addEventListener('scroll', function () {
        if (my按钮.style.display !== 'block') return;
        my按钮.style.display = 'none';
        const my下 = document.elementFromPoint(my鼠标X, my鼠标Y);
        my按钮.style.display = 'block';
        const my行 = my下 && my下.closest ? my下.closest('tr.team_row') : null;
        if (!my行) {
            my当前行 = null;
            my按钮.style.display = 'none';
            return;
        }
        my当前行 = my行;
        my贴到行左下角(my行);
    }, true);
    my按钮.addEventListener('click', function (my事件) {
        my事件.stopPropagation();
        my执行复制(my当前行, '按钮');
    });
    document.addEventListener('mouseover', function (my事件) {
        if (my按钮.contains(my事件.target)) return;
        const my行 = my事件.target.closest ? my事件.target.closest('tr.team_row') : null;
        if (!my行) {
            if (my显示定时器) { clearTimeout(my显示定时器); my显示定时器 = null; }
            my当前行 = null;
            my按钮.style.display = 'none';
            return;
        }
        if (my行 === my当前行) return;
        if (my显示定时器) { clearTimeout(my显示定时器); my显示定时器 = null; }
        my当前行 = my行;
        my鼠标X = my事件.clientX;
        my鼠标Y = my事件.clientY;
        my显示定时器 = setTimeout(function () {
            if (my当前行 !== my行) return;
            my显示定时器 = null;
            my贴到行左下角(my行);
        }, my配置.显示延时毫秒);
    });
    document.addEventListener('keydown', function (my事件) {
        if (!my事件.ctrlKey || !my事件.altKey) return;
        if (my事件.code !== 'KeyC' && String(my事件.key || '').toLowerCase() !== 'c') return;
        let my行 = my当前行;
        if (!my行 || !my行.isConnected) {
            const my行们 = document.querySelectorAll('tr.team_row');
            for (let i = 0; i < my行们.length; i++) {
                if (my行们[i].style && my行们[i].style.backgroundColor === my配置.高亮颜色) {
                    my行 = my行们[i];
                    break;
                }
            }
        }
        if (!my行) { my记日志('Ctrl+Alt+C：没有当前行'); return; }
        my事件.preventDefault();
        my执行复制(my行, '快捷键');
    });
    my记日志('模块9 已启动');
})();
