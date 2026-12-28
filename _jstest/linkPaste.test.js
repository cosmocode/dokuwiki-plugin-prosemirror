import assert from 'node:assert/strict';
import test from 'node:test';
import { Schema } from '../dist/prosemirror.js';
import getSpec from '../script/schema.js';
import { parsePastedLink } from '../script/linkHelpers.js';

globalThis.window = globalThis.window || {};
globalThis.DOKU_BASE = '/';

/** Schemes of core's default conf/scheme.conf, as sent in JSINFO.URL_SCHEMES */
const SCHEMES = ['http', 'https', 'telnet', 'gopher', 'wais', 'ftp', 'ed2k', 'irc', 'ldap'];

/**
 * Create a fake pasted <a> element
 *
 * @param {string|null} href
 * @param {string} text
 * @param {object} options
 * @param {string|null} options.image the class of an <img> inside, null for none
 * @param {object} options.attrs further attributes
 * @return {object}
 */
function fakeLink(href, text = '', { image = null, attrs = {} } = {}) {
    const all = { ...attrs };
    if (href !== null) {
        all.href = href;
    }
    return {
        getAttribute: name => (name in all ? all[name] : null),
        textContent: text,
        // enough of querySelector() for DOKUWIKI_IMAGE_SELECTOR
        querySelector: selector => (image !== null && selector.split(',').includes(`img.${image}`) ? {} : null),
    };
}

/**
 * Parse a pasted link with core's default schemes
 *
 * @param {string|null} href
 * @param {string} text
 * @param {object} options see fakeLink()
 * @return {object|false}
 */
function paste(href, text = '', options = {}) {
    return parsePastedLink(fakeLink(href, text, options), SCHEMES);
}

test('web links become external links', () => {
    assert.deepEqual(paste('https://example.com/a?b=c#d', 'Example'), {
        'data-type': 'externallink',
        'data-inner': 'https://example.com/a?b=c#d',
        'data-name': 'Example',
    });
    assert.equal(paste('http://example.com/x', 'x')['data-inner'], 'http://example.com/x');
    assert.equal(paste('ftp://example.com/x', 'x')['data-inner'], 'ftp://example.com/x');
    assert.equal(paste('  HTTPS://Example.com/x ', 'x')['data-inner'], 'https://example.com/x');
    assert.equal(paste('//example.com/x', 'x')['data-inner'], 'https://example.com/x');
    // a link into this wiki is external too
    assert.equal(paste('https://wiki.example/doku.php?id=start', 'start')['data-type'], 'externallink');
});

test('the scheme must be in the allowed list', () => {
    assert.equal(paste('irc://irc.example.com/chan', 'chat')['data-type'], 'externallink');
    assert.equal(paste('news://example.com/x', 'x'), false);
    assert.equal(parsePastedLink(fakeLink('news://example.com/x', 'x'), [...SCHEMES, 'news'])['data-type'], 'externallink');
    assert.equal(parsePastedLink(fakeLink('https://example.com/', 'x'), undefined), false);
    assert.equal(paste('javascript:alert(1)', 'x'), false);
    assert.equal(paste('javascript://%0Aalert(1)', 'x'), false);
    assert.equal(paste('data:text/html,x', 'x'), false);
    assert.equal(paste('tel:+491234', 'call'), false);
});

test('relative links, jump marks and empty targets are pasted as text', () => {
    ['/docs/x', 'page.html', '../x', '?q=1', '#top', '#_Toc12345', '#_Ref1', '', '   '].forEach((href) => {
        assert.equal(paste(href, 'text'), false, href);
    });
    assert.equal(paste(null, 'anchor'), false);
});

test('characters that end the target are encoded', () => {
    assert.equal(paste('https://example.com/a|b]]c[d?x=|#]', 'x')['data-inner'], 'https://example.com/a%7Cb%5D%5Dc%5Bd?x=%7C#%5D');
    assert.equal(paste('http://[::1]:8080/a|b', 'x')['data-inner'], 'http://[::1]:8080/a%7Cb');
    // url.search and url.hash drop an empty query or fragment, the target keeps it
    assert.equal(paste('https://x.org/a|b?#', 'x')['data-inner'], 'https://x.org/a%7Cb?#');
    assert.equal(paste('https://x.org/a|b?', 'x')['data-inner'], 'https://x.org/a%7Cb?');
    assert.equal(paste('https://x.org/a]b#', 'x')['data-inner'], 'https://x.org/a%5Db#');
    // a scheme without an origin
    assert.equal(paste('irc://host/a|b', 'x')['data-inner'], 'irc://host/a%7Cb');
    // user info
    assert.equal(paste('https://u|v@x.org/', 'x')['data-inner'], 'https://u%7Cv@x.org/');
});

test('email links keep the address and the query', () => {
    assert.deepEqual(paste('mailto:a.b@example.com', 'Write us'), {
        'data-type': 'emaillink',
        'data-inner': 'a.b@example.com',
        'data-name': 'Write us',
    });
    assert.equal(paste('mailto:a@example.com?subject=Hi%20there&cc=b@example.com', 'x')['data-inner'], 'a@example.com?subject=Hi%20there&cc=b@example.com');
    assert.equal(paste('mailto:a@example.com?subject=a|b]]c[d', 'x')['data-inner'], 'a@example.com?subject=a%7Cb%5D%5Dc%5Bd');
    // an empty query is dropped from url.search, a fragment is ignored
    assert.equal(paste('mailto:a@example.com?', 'x')['data-inner'], 'a@example.com');
    assert.equal(paste('mailto:a@example.com#x', 'x')['data-inner'], 'a@example.com');
    assert.equal(paste('mailto:a%2Bb@example.com', 'x')['data-inner'], 'a+b@example.com');
    assert.equal(paste('MAILTO:a@example.com', 'x')['data-inner'], 'a@example.com');
    assert.equal(paste('mailto:a@example.com,b@example.com', 'x'), false);
    assert.equal(paste('mailto:a|b@example.com', 'x'), false);
    assert.equal(paste('mailto:', 'x'), false);
    assert.equal(paste('mailto:%E0%A4%A', 'x'), false);
});

test('mail-guarded addresses from a rendered DokuWiki page', () => {
    const attrs = paste('mailto:a%20%5Bdot%5D%20b%20%5Bat%5D%20my%20%5Bdash%5D%20host%20%5Bdot%5D%20com', 'a [dot] b [at] my [dash] host [dot] com');
    assert.deepEqual(attrs, { 'data-type': 'emaillink', 'data-inner': 'a.b@my-host.com', 'data-name': null });
    // core guards only the address, the query is kept as it is
    const withQuery = paste('mailto:a%20%5Bat%5D%20example%20%5Bdot%5D%20com?subject=a.b', 'a [at] example [dot] com?subject=a.b');
    assert.deepEqual(withQuery, { 'data-type': 'emaillink', 'data-inner': 'a@example.com?subject=a.b', 'data-name': null });
    // a text that is only the address stays the name, but not guarded
    const textWithoutQuery = paste('mailto:a%20%5Bat%5D%20example%20%5Bdot%5D%20com?subject=x', 'a [at] example [dot] com');
    assert.deepEqual(textWithoutQuery, { 'data-type': 'emaillink', 'data-inner': 'a@example.com?subject=x', 'data-name': 'a@example.com' });
});

test('file links and Windows shares are pasted as text', () => {
    assert.equal(paste('\\\\server\\share\\path', 'Docs'), false);
    assert.equal(paste('file://server/share/path', 'x'), false);
    assert.equal(paste('file://///server/share/doc', 'doc'), false);
    assert.equal(paste('file:///C:/x', 'x'), false);
});

test('a text equal to the target gives no name', () => {
    assert.equal(paste('https://example.com/x', 'https://example.com/x')['data-name'], null);
    assert.equal(paste('https://example.com', 'https://example.com')['data-name'], null);
    assert.equal(paste('https://example.com/', 'https://example.com')['data-name'], null);
    assert.equal(paste('mailto:a@example.com', 'a@example.com')['data-name'], null);
    assert.equal(paste('mailto:a@example.com', 'mailto:a@example.com')['data-name'], null);
    assert.equal(paste('mailto:a@example.com?subject=Hi', 'a@example.com?subject=Hi')['data-name'], null);
    assert.equal(paste('mailto:a@example.com?subject=Hi', 'mailto:a@example.com?subject=Hi')['data-name'], null);
    // without a name the link would show the query too
    assert.equal(paste('mailto:a@example.com?subject=Hi', 'a@example.com')['data-name'], 'a@example.com');
    assert.equal(paste('https://example.com/x', '')['data-name'], null);
    assert.equal(paste('https://example.com/x', ' \n ')['data-name'], null);
});

test('the name is cleaned for the wiki syntax', () => {
    assert.equal(paste('https://example.com/', '  two\n  lines\u00A0here ')['data-name'], 'two lines here');
    assert.equal(paste('https://example.com/', 'hy\u00ADphen\u200Bated')['data-name'], 'hyphenated');
    assert.equal(paste('https://example.com/', 'a]]b')['data-name'], 'a] ]b');
    assert.equal(paste('https://example.com/', 'a]]]b')['data-name'], 'a] ] ]b');
    assert.equal(paste('https://example.com/', 'a]]]]')['data-name'], 'a] ] ] ]');
    assert.equal(paste('https://example.com/', '{{x.png}}')['data-name'], '{ {x.png}}');
    assert.equal(paste('https://example.com/', 'a {{x.png}}')['data-name'], 'a {{x.png}}');
});

test('a link without text, e.g. around an image or icon, is pasted without a name', () => {
    assert.deepEqual(paste('https://example.com/', ''), {
        'data-type': 'externallink',
        'data-inner': 'https://example.com/',
        'data-name': null,
    });
    assert.equal(paste('https://example.com/', '', { image: 'logo' })['data-name'], null);
    assert.equal(paste('https://example.com/', 'caption')['data-name'], 'caption');
});

test('a link around a DokuWiki image only is skipped, so the image is pasted', () => {
    for (const image of ['media', 'medialeft', 'mediacenter', 'mediaright']) {
        assert.equal(paste('https://wiki.example.com/_detail/a.png', ' ', { image }), false);
    }
    assert.equal(paste('https://wiki.example.com/_detail/a.png', 'caption', { image: 'media' })['data-name'], 'caption');
});

/**
 * Parse an <a> with the link node's parse rules, as ProseMirror does
 *
 * Tries the rules by priority and uses the first one whose tag matches and whose getAttrs doesn't
 * return false.
 *
 * @param {object} dom a fake element
 * @return {object|false}
 */
function parseWithSchema(dom) {
    globalThis.JSINFO = { id: 'wiki:start', URL_SCHEMES: SCHEMES };
    const schema = new Schema(getSpec());
    const rules = [...schema.nodes.link.spec.parseDOM].sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50));
    for (const rule of rules) {
        const attrName = rule.tag.match(/^a\[([a-z-]+)\]$/)[1];
        if (dom.getAttribute(attrName) !== null) {
            const attrs = rule.getAttrs(dom);
            if (attrs !== false) {
                return attrs;
            }
        }
    }
    return false;
}

test('the editor rule comes first, rejected links fall back to the href', () => {
    const copied = fakeLink('https://wiki.example/doku.php?id=wiki:x', 'x', {
        attrs: { 'data-type': 'internallink', 'data-inner': 'wiki:x' },
    });
    assert.equal(parseWithSchema(copied)['data-type'], 'internallink');

    const unknown = fakeLink('https://example.com/x', 'x', { attrs: { 'data-type': 'locallink', 'data-inner': '#x' } });
    assert.deepEqual(parseWithSchema(unknown), {
        'data-type': 'externallink',
        'data-inner': 'https://example.com/x',
        'data-name': 'x',
    });

    const disallowed = fakeLink('news://example.com/x', 'x', {
        attrs: { 'data-type': 'externallink', 'data-inner': 'news://example.com/x' },
    });
    assert.equal(parseWithSchema(disallowed), false);
});
