/**
 * Display and clipboard logic for the `link` node
 *
 * Used by the schema (`toDOM`, `parseDOM`, `leafText` in `script/schema.js`) and by
 * `LinkView`. The schema is also loaded in Node by `npm test`, so this module must not import
 * anything and must not touch browser globals (`window`, `DOKU_BASE`, `JSINFO`, jQuery) at
 * import time.
 */

/**
 * Link types the renderer emits, see `renderer_plugin_prosemirror`
 *
 * `other` is a Windows share. The renderer never emits `windowssharelink` or `locallink`:
 * `WindowsShareLinkNode::render()` writes Windows shares as `other` and
 * `LocalLinkNode::render()` writes `[[#section]]` as `internallink`. A pasted node with either
 * type would not save, so both are rejected.
 */
export const LINK_TYPES = ['internallink', 'externallink', 'interwikilink', 'emaillink', 'other'];

/** The images of a rendered DokuWiki page, which the image node's first parse rule reads */
export const DOKUWIKI_IMAGE_SELECTOR = 'img.media,img.medialeft,img.mediacenter,img.mediaright';

/** Attributes kept when an `<img>` from the clipboard is rebuilt */
const IMAGE_ATTRIBUTES = ['src', 'class', 'width', 'height', 'alt', 'title', 'loading'];

/**
 * Whether an external link target may become a link
 *
 * The same rule as core's `Doku_Renderer_xhtml::externallink()`, which shows any other target
 * as plain text: the text before the first `://`, lower-cased, must be one of the schemes from
 * `getSchemes()` (`conf/scheme.conf`). The page source can hold any `scheme://` target, e.g.
 * `[[javascript://%0Aalert(1)]]`, so this is checked on every render, not only on paste.
 *
 * @param {string} url the link's `data-inner`
 * @param {string[]} schemes the allowed schemes, `JSINFO.URL_SCHEMES` in the browser
 * @return {boolean}
 */
export function isAllowedExternalUrl(url, schemes) {
    if (typeof url !== 'string' || !Array.isArray(schemes)) {
        return false;
    }
    const [scheme] = url.split('://');
    return schemes.includes(scheme.toLowerCase());
}

/**
 * Get the href for a link target
 *
 * @param {string} linktype the link's `data-type`
 * @param {string} inner the target, as in `data-inner` or `data-resolvedID`
 * @param {string[]} schemes the allowed schemes of external links
 * @return {string|false} false for interwiki links, which need the server to resolve them,
 *         and for external links whose scheme is not allowed
 */
export function transformInnerToHref(linktype, inner, schemes) {
    switch (linktype) {
    case 'externallink':
        return isAllowedExternalUrl(inner, schemes) ? inner : false;
    case 'emaillink':
        return `mailto:${inner}`;
    case 'internallink': {
        return `${DOKU_BASE}doku.php?id=${inner.replace('?', '&')}`;
    }
    case 'other':
        if (inner.substr(0, '\\\\'.length) === '\\\\') {
            return `file:///${inner.replaceAll('\\', '/')}`;
        }
        return inner;
    case 'interwikilink':
        return false;
    default:
        console.log(`unknown linktype: ${linktype}`);
        return false;
    }
}

/**
 * Get a link's text when neither the wiki syntax nor the server gave one
 *
 * @param {string} linktype the link's `data-type`
 * @param {string} inner the link's `data-inner`
 * @return {string|false}
 */
export function getDefaultNameFromInner(linktype, inner) {
    switch (linktype) {
    case 'externallink':
    case 'other':
    case 'emaillink':
        return inner;
    case 'interwikilink': {
        return inner.split(/>/)[1];
    }
    case 'internallink': { // FIXME we have to get the actual name from the server via ajax
        const id = inner.split(/[?|#]/)[0];
        return id.split(':').pop();
    }
    default:
        console.warn(`unknown linktype: ${linktype}`);
        return false;
    }
}

/**
 * Get a link's title attribute when the server didn't give one
 *
 * @param {string} linktype the link's `data-type`
 * @param {string} inner the link's `data-inner`
 * @return {string|false}
 */
export function getTitleFromInner(linktype, inner) {
    switch (linktype) {
    case 'externallink':
    case 'other':
    case 'emaillink':
    case 'interwikilink':
        return inner;
    case 'internallink': { // FIXME we have to get the actual title for relative links from the server via ajax
        const id = inner.split(/[?|#]/)[0];
        return id;
    }
    default:
        console.warn(`unknown linktype: ${linktype}`);
        return false;
    }
}

/**
 * Get a link's CSS class when the server didn't give one
 *
 * @param {string} linktype the link's `data-type`
 * @return {string|false}
 */
export function getClassFromType(linktype) {
    switch (linktype) {
    case 'externallink':
        return 'urlextern';
    case 'emaillink':
        return 'mail';
    case 'interwikilink':
    case 'internallink':
        return ''; // FIXME we need ajax to show whether the page exists or not
    case 'other':
        return 'windows'; // FIXME what could other possible uses for 'other' be?
    default:
        console.log(`unknown linktype to return class from: ${linktype}`);
        return false;
    }
}

/**
 * Whether a link's name is an image
 *
 * @param {object} attrs the link node's attributes
 * @return {boolean}
 */
export function isImageLink(attrs) {
    return Boolean(attrs['image-id'] && attrs['image-id'].length > 0);
}

/**
 * Get the text a link shows
 *
 * An image link shows the image itself in the editor (`LinkView`); as text it is the image's
 * title, or its ID.
 *
 * @param {object} attrs the link node's attributes
 * @return {string}
 */
export function getLinkText(attrs) {
    if (attrs['data-name']) {
        return attrs['data-name'];
    }
    if (isImageLink(attrs)) {
        return attrs['image-title'] || attrs['image-id'];
    }
    if (attrs['data-resolvedName']) {
        return attrs['data-resolvedName'];
    }
    return getDefaultNameFromInner(attrs['data-type'], attrs['data-inner']) || '';
}

/**
 * Get the href, title and class a link has in the editor
 *
 * `data-resolvedUrl` is used only for interwiki links: the server sets it only for them, and
 * on any other type it would bypass the scheme check of an external link's target.
 *
 * @param {object} attrs the link node's attributes
 * @param {string[]} schemes the allowed schemes of external links
 * @return {{href: (string|false), title: (string|false), class: (string|false)}}
 */
export function getLinkDisplayAttributes(attrs, schemes) {
    const type = attrs['data-type'];

    let href = type === 'interwikilink' ? attrs['data-resolvedUrl'] : null;
    if (!href) {
        href = transformInnerToHref(type, attrs['data-resolvedID'] || attrs['data-inner'], schemes);
    }

    const title = attrs['data-resolvedTitle'] || getTitleFromInner(type, attrs['data-inner']);

    let cssClass;
    if (isImageLink(attrs)) {
        cssClass = 'media';
    } else if (attrs['data-resolvedClass']) {
        cssClass = attrs['data-resolvedClass'];
    } else {
        cssClass = getClassFromType(type);
    }

    return { href, title, class: cssClass };
}

/**
 * Make an href absolute
 *
 * @param {string} href
 * @param {string|null} baseUrl the URL to resolve a relative href against, null to keep it
 * @return {string} the absolute href, or the href as it is if it can't be resolved
 */
function resolveHref(href, baseUrl) {
    if (!baseUrl) {
        return href;
    }
    try {
        return new URL(href, baseUrl).href;
    } catch (e) {
        return href;
    }
}

/**
 * Build the `<a>` a link is copied to the clipboard as
 *
 * Carries every node attribute, so `parseLinkAttributes()` restores the node, and a real
 * href, title and text, so the link also works when pasted into other programs. The image of
 * an image link is not included, it is copied as a text link.
 *
 * @param {object} attrs the link node's attributes
 * @param {string|null} sourceId the ID of the page the link is copied from
 * @param {string|null} baseUrl the URL to resolve a relative href against, null to keep it
 * @param {string[]} schemes the allowed schemes of external links
 * @return {Array} a ProseMirror DOMOutputSpec
 */
export function linkToDOM(attrs, sourceId, baseUrl, schemes) {
    const display = getLinkDisplayAttributes(attrs, schemes);
    const domAttrs = { ...attrs };
    if (display.href) {
        domAttrs.href = resolveHref(display.href, baseUrl);
    }
    if (display.title) {
        domAttrs.title = display.title;
    }
    if (display.class) {
        domAttrs.class = display.class;
    }
    if (sourceId) {
        domAttrs['data-sourceid'] = sourceId;
    }
    return ['a', domAttrs, getLinkText(attrs)];
}

/**
 * Escape a string for use in a double-quoted HTML attribute
 *
 * @param {string} value
 * @return {string}
 */
function escapeAttribute(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Check that an image `src` is a relative URL or an `http:` or `https:` URL
 *
 * Only such a `src` is safe to write with `innerHTML`. It may still point to a missing image.
 *
 * @param {string|null} src the image's `src` attribute
 * @return {boolean}
 */
function isWebImageSource(src) {
    if (!src) {
        return false;
    }
    try {
        // A relative src takes the https: protocol of this placeholder base. The base is never loaded.
        const { protocol } = new URL(src, 'https://relative.invalid/');
        return protocol === 'http:' || protocol === 'https:';
    } catch (e) {
        return false;
    }
}

/**
 * Make the image HTML of a pasted image link safe for `innerHTML`
 *
 * `LinkView` writes `data-resolvedImage` with `innerHTML`, and a web page can put any HTML
 * there. Only a single `<img>` is kept, rebuilt from an allow list of attributes, with a
 * relative or `http(s):` `src`.
 *
 * @param {string} html the pasted `data-resolvedImage`
 * @param {function(string): Document} parseHtml parses HTML into an inert document,
 *        `DOMParser` in the browser
 * @return {string} the rebuilt `<img>`, or '' if the HTML is anything else
 */
export function sanitizeImageHtml(html, parseHtml) {
    if (!html) {
        return '';
    }
    const { children } = parseHtml(html).body;
    if (children.length !== 1 || children[0].tagName.toUpperCase() !== 'IMG') {
        return '';
    }
    const img = children[0];
    if (!isWebImageSource(img.getAttribute('src'))) {
        return '';
    }

    const attributes = IMAGE_ATTRIBUTES
        .filter(name => img.getAttribute(name) !== null)
        .map(name => `${name}="${escapeAttribute(img.getAttribute(name))}"`);
    return `<img ${attributes.join(' ')} />`;
}

/**
 * Make a pasted internal link point to the same page from the page it is pasted into
 *
 * `data-inner` is saved as it is, so a relative target (`syntax`, `..:page`, `#section`)
 * copied to another page would point somewhere else. It is rebuilt from the absolute
 * `data-resolvedID`, relative to the current page, keeping a `?query` and `#section`.
 *
 * @param {object} attrs the link node's attributes
 * @param {string|null} sourceId the page the link was copied from, null if unknown
 * @param {string} currentId the page the link is pasted into
 * @param {function(string, string): string} createRelativeID core's
 *        `LinkWizard.createRelativeID(ref, id)`
 * @return {object} the attributes, with `data-inner` changed if needed
 */
export function retargetLink(attrs, sourceId, currentId, createRelativeID) {
    const inner = attrs['data-inner'];
    if (
        attrs['data-type'] !== 'internallink'
        || sourceId === currentId
        || inner.startsWith(':')
        || !attrs['data-resolvedID']
    ) {
        return attrs;
    }

    const page = attrs['data-resolvedID'].split('#')[0];
    const suffix = inner.match(/[?#].*$/);
    const target = createRelativeID(currentId, page) + (suffix ? suffix[0] : '');
    return { ...attrs, 'data-inner': target };
}

/**
 * Read every attribute of a node spec from an element
 *
 * @param {{getAttribute: function(string): (string|null)}} dom
 * @param {object} attrSpecs the node spec's `attrs`
 * @return {object} the attributes, the spec's default for each one the element doesn't have
 */
function readAttributes(dom, attrSpecs) {
    const attrs = {};
    Object.entries(attrSpecs).forEach(([name, spec]) => {
        const value = dom.getAttribute(name);
        attrs[name] = value === null ? spec.default : value;
    });
    return attrs;
}

/**
 * Whether a copied link's type and target are ones the renderer produces
 *
 * @param {string} type the link's `data-type`
 * @param {*} inner the link's `data-inner`
 * @param {string[]} schemes the allowed schemes of external links
 * @return {boolean}
 */
function isValidCopiedTarget(type, inner, schemes) {
    if (!LINK_TYPES.includes(type) || typeof inner !== 'string' || inner === '') {
        return false;
    }
    if (type === 'other') {
        return inner.startsWith('\\\\');
    }
    if (type === 'externallink') {
        return isAllowedExternalUrl(inner, schemes);
    }
    return true;
}

/**
 * Read a link node's attributes from a pasted `<a>`
 *
 * Accepts only what `linkToDOM()` produces. Returns false for anything else, so the text is
 * pasted without the link.
 *
 * @param {{getAttribute: function(string): (string|null)}} dom the pasted element
 * @param {object} attrSpecs the link node spec's `attrs`
 * @param {object} context
 * @param {string} context.currentId the page the link is pasted into
 * @param {function(string, string): string|null} context.createRelativeID core's
 *        `LinkWizard.createRelativeID`, null to never rewrite targets
 * @param {function(string): Document} context.parseHtml parses HTML into an inert document
 * @param {string[]} context.schemes the allowed schemes of external links
 * @return {object|false}
 */
export function parseLinkAttributes(dom, attrSpecs, context) {
    let attrs = readAttributes(dom, attrSpecs);
    if (!isValidCopiedTarget(attrs['data-type'], attrs['data-inner'], context.schemes)) {
        return false;
    }
    // An interwiki URL from the clipboard can't be checked: interwiki.conf may use any scheme
    // (skype:, tel:), and the URL is only right for the wiki it was copied from. Without it the
    // link has no href until the server resolves it again (page load, editor toggle, link dialog).
    attrs['data-resolvedUrl'] = null;
    attrs['data-resolvedImage'] = sanitizeImageHtml(attrs['data-resolvedImage'], context.parseHtml);

    if (context.createRelativeID && context.currentId) {
        attrs = retargetLink(attrs, dom.getAttribute('data-sourceid'), context.currentId, context.createRelativeID);
    }
    return attrs;
}

/**
 * Valid email address, as core's `MailUtils::PREG_PATTERN_VALID_EMAIL` but anchored
 *
 * Unlike core's pattern, the local part doesn't allow `{`, `|` and `}`. A `|` would end the
 * target in the saved `[[address|name]]` syntax.
 */
const EMAIL_PATTERN = /^[0-9a-zA-Z!#$%&'*+/=?^_`~-]+(?:\.[0-9a-zA-Z!#$%&'*+/=?^_`~-]+)*@(?:[0-9a-z][0-9a-z-]*\.)+[a-z]{2,63}$/i;

/**
 * Collapse whitespace and remove invisible characters from a pasted link text
 *
 * Soft hyphens and zero-width characters come from Word and from hyphenated web pages.
 *
 * @param {string} text
 * @return {string}
 */
function cleanPastedText(text) {
    return text.replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Undo the `visible` mail guard of a rendered DokuWiki page (`MailUtils::obfuscate()`)
 *
 * @param {string} address
 * @return {string}
 */
function unguardEmail(address) {
    return address.replace(/ \[at\] /g, '@').replace(/ \[dot\] /g, '.').replace(/ \[dash\] /g, '-');
}

/**
 * The target of a pasted link
 *
 * @typedef {object} PastedTarget
 * @property {string} type the link's `data-type`
 * @property {string} inner the link's `data-inner`
 * @property {string[]} plain the texts that are the same as the target, so they need no name
 */

/**
 * Percent-encode the characters that would end a URL target in `[[target|name]]`
 *
 * Core splits `[[…]]` at the first `|` and outputs the URL as it is, so `|`, `[` and `]` are
 * encoded.
 *
 * @param {string} text a part of the URL after the host
 * @return {string}
 */
function encodeTargetSyntax(text) {
    return text.replace(/[|[\]]/g, encodeURIComponent);
}

/**
 * Get the target of a pasted `mailto:` link
 *
 * @param {URL} url the parsed `href`
 * @param {string} href the `href` as it was pasted
 * @return {PastedTarget|false} false if the address is not valid
 */
function getEmailTarget(url, href) {
    let address;
    try {
        address = unguardEmail(decodeURIComponent(url.pathname));
    } catch (e) {
        return false;
    }
    if (!EMAIL_PATTERN.test(address)) {
        return false;
    }
    // Core splits the target at the first `?` and links the query as it is
    // (`MailUtils::obfuscateUrl()`).
    const inner = address + encodeTargetSyntax(url.search);
    return { type: 'emaillink', inner, plain: [inner, `mailto:${inner}`, href] };
}

/**
 * Get the target of a pasted external link
 *
 * @param {URL} url the parsed `href`
 * @param {string} href the `href` as it was pasted
 * @param {string[]} schemes the allowed schemes of external links
 * @return {PastedTarget|false} false if the scheme is not allowed
 */
function getExternalTarget(url, href, schemes) {
    if (!isAllowedExternalUrl(url.href, schemes)) {
        return false;
    }
    // The URL parser encodes `|` and `]` in the user info but not after the host; the host
    // keeps its brackets (IPv6).
    const [, authority, rest] = url.href.match(/^([^:]+:\/\/[^/?#]*)(.*)$/s);
    const inner = authority + encodeTargetSyntax(rest);
    return { type: 'externallink', inner, plain: [href, url.href, inner] };
}

/**
 * Get the link target for a pasted `href`, without the link text
 *
 * @param {string} href the trimmed `href`, not empty, not starting with `#`
 * @param {string[]} schemes the allowed schemes of external links
 * @return {PastedTarget|false}
 */
function getPastedLinkTarget(href, schemes) {
    let url;
    try {
        url = new URL(href.startsWith('//') ? `https:${href}` : href);
    } catch (e) {
        // a relative URL, the clipboard doesn't contain the URL of the page it was copied from
        return false;
    }

    if (url.protocol === 'mailto:') {
        return getEmailTarget(url, href);
    }
    return getExternalTarget(url, href, schemes);
}

/**
 * Change a link name so it can be saved unescaped into `[[target|name]]`
 *
 * @param {string} name
 * @return {string} the name without `]]`, and not exactly `{{…}}`, which would be saved as an
 *         image link
 */
function escapeLinkName(name) {
    const escaped = name.replace(/\](?=\])/g, '] ');
    if (/^\{\{[^}]*\}\}$/.test(escaped)) {
        return `{ ${escaped.substring(1)}`;
    }
    return escaped;
}

/**
 * Get the name of a pasted link
 *
 * @param {string} text the link's cleaned text
 * @param {PastedTarget} target the link's target
 * @return {string|null} null if the text is empty or the same as the target
 */
function getPastedLinkName(text, target) {
    const isEmail = target.type === 'emaillink';
    // the text of a rendered DokuWiki email link may be mail-guarded like its href
    const name = isEmail ? unguardEmail(text) : text;

    const comparable = isEmail ? value => value : value => value.replace(/\/$/, '');
    if (name === '' || target.plain.map(comparable).includes(comparable(name))) {
        return null;
    }
    return escapeLinkName(name);
}

/**
 * Read a link node's attributes from an `<a href>` copied from a web page, an email or an
 * office program
 *
 * Every target becomes an external or email link. Jump marks, relative URLs and disallowed
 * schemes (also `file:` and Windows shares) give false, so only the text is pasted. A link
 * without text, e.g. around an image or an icon, gets no name, so it shows its target. Only a
 * link around a DokuWiki image without text gives false, so the image is pasted instead.
 *
 * @param {{getAttribute: function(string): (string|null), textContent: string,
 *         querySelector: function(string): (object|null)}} dom the pasted element
 * @param {string[]} schemes the allowed schemes of external links
 * @return {object|false} the attributes, or false if the link is not pasted
 */
export function parsePastedLink(dom, schemes) {
    const text = cleanPastedText(dom.textContent || '');
    if (text === '' && dom.querySelector(DOKUWIKI_IMAGE_SELECTOR)) {
        return false;
    }

    const href = (dom.getAttribute('href') || '').trim();
    // jump marks, e.g. Word's #_Toc…
    if (href === '' || href.startsWith('#')) {
        return false;
    }
    const target = getPastedLinkTarget(href, schemes);
    if (!target) {
        return false;
    }

    return {
        'data-type': target.type,
        'data-inner': target.inner,
        'data-name': getPastedLinkName(text, target),
    };
}
