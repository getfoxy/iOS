#!/usr/bin/env python3
"""legal-from-site.py: the website's Terms and Privacy pages, as the plain content Foxy shows inside the app.

    python3 tools/legal-from-site.py tools/legal-source          # rewrite the texts in Web/foxy-legal.js
    python3 tools/legal-from-site.py tools/legal-source --check  # say whether Web/foxy-legal.js still matches the pages

<site-pages> is the folder that holds terms/index.html and privacy/index.html, the pages served at
getfoxy.io/terms and getfoxy.io/privacy. The copies kept in this repository, tools/legal-source, are the source:
change them with the site, then run this. Only what is inside <main> is read: headings, paragraphs and lists, with
bold kept and every link turned into plain text (the app opens nothing outside itself). A link whose words are not
its own address keeps the address after it in brackets, so nothing the page pointed at is lost. Each text ends with
one line naming where the latest version is.

Words inside <main> that this reader would drop or lose the shape of (in a tag it does not handle, such as a div,
a span, em or a table, or loose between blocks) stop it, with or without --check: the app's text would otherwise
quietly say less than the page.

The texts go between the two BEGIN/END marks in Web/foxy-legal.js and nothing else in that file is touched. The
standard library only; no network.
"""
import json
import os
import re
import sys
from html.parser import HTMLParser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
TARGET = os.path.join(ROOT, 'Web', 'foxy-legal.js')
BEGIN = '/* BEGIN TEXTS (tools/legal-from-site.py writes this part) */'
END = '/* END TEXTS */'
PAGES = ('terms', 'privacy')
# the tags inside <main> this reader knows what to do with; words in any other stop it
HANDLED = {'main', 'h1', 'h2', 'h3', 'p', 'li', 'ul', 'ol', 'b', 'strong', 'a', 'br'}
# tags that never close, so are never open around words
VOID = {'br', 'img', 'hr', 'wbr', 'input', 'meta', 'link', 'source', 'area', 'col', 'embed', 'track'}


class Blocks(HTMLParser):
    """Headings, paragraphs and list items, each a list of runs: a string, or ['b', string] for bold."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.inside = False
        self.blocks = []
        self.kind = None
        self.runs = []
        self.bold = 0
        self.href = None
        self.link_text = ''
        self.open = []          # the tags open inside <main>, innermost last
        self.unread = []        # words inside <main> this reader would drop: (tag, words)

    def handle_starttag(self, tag, attrs):
        if tag == 'main':
            self.inside = True
            return
        if not self.inside:
            return
        if tag not in VOID:
            self.open.append(tag)
        if tag in ('h1', 'h2', 'h3', 'p', 'li'):
            self.kind = {'h3': 'h2'}.get(tag, tag)
            self.runs = []
        elif tag in ('b', 'strong'):
            self.bold += 1
        elif tag == 'a':
            self.href = dict(attrs).get('href') or ''
            self.link_text = ''
        elif tag == 'br':
            self.text(' ')

    def handle_endtag(self, tag):
        if tag == 'main':
            self.inside = False
            return
        if not self.inside:
            return
        if tag in self.open:
            while self.open and self.open.pop() != tag:
                pass
        if tag in ('b', 'strong'):
            self.bold -= 1
        elif tag == 'a' and self.href is not None:
            href, words = self.href, self.link_text.strip()
            self.href = None
            address = re.sub(r'^(mailto:|https?://)', '', href).rstrip('/')
            # an outside address the words do not already say goes after them, as text
            if re.match(r'^https?://', href) and address not in words:
                self.text(' (' + address + ')')
        elif tag in ('h1', 'h2', 'h3', 'p', 'li') and self.kind:
            runs = self.tidy(self.runs)
            if runs:
                self.blocks.append([self.kind, runs])
            self.kind = None

    def handle_data(self, data):
        if not self.inside:
            return
        if data.strip():
            strange = [t for t in self.open if t not in HANDLED]
            if strange or not self.kind:
                self.unread.append((strange[-1] if strange else 'no block', data.strip()[:60]))
        if not self.kind:
            return
        if self.href is not None:
            self.link_text += data
        self.text(data)

    def text(self, data):
        data = re.sub(r'\s+', ' ', data)
        if self.bold:
            self.runs.append(['b', data])
        else:
            self.runs.append(data)

    @staticmethod
    def tidy(runs):
        out = []
        for r in runs:
            # runs of the same kind side by side are one run
            if out and isinstance(r, str) and isinstance(out[-1], str):
                out[-1] += r
            elif out and isinstance(r, list) and isinstance(out[-1], list):
                out[-1] = ['b', out[-1][1] + r[1]]
            else:
                out.append(r)
        if out and isinstance(out[0], str):
            out[0] = out[0].lstrip()
        if out and isinstance(out[0], list):
            out[0] = ['b', out[0][1].lstrip()]
        if out and isinstance(out[-1], str):
            out[-1] = out[-1].rstrip()
        if out and isinstance(out[-1], list):
            out[-1] = ['b', out[-1][1].rstrip()]
        out = [r for r in out if (r if isinstance(r, str) else r[1])]
        # a block of one plain run is just its string
        if len(out) == 1 and isinstance(out[0], str):
            return out[0]
        return out


def read(folder, name):
    with open(os.path.join(folder, name, 'index.html'), encoding='utf8') as f:
        p = Blocks()
        p.feed(f.read())
    if p.unread:
        sys.exit('FAIL  %s/%s/index.html has words inside <main> this reader does not take in:\n' % (folder, name)
                 + '\n'.join('      <%s> %s' % u for u in p.unread)
                 + '\n      teach tools/legal-from-site.py the tag, or change the page')
    if not p.blocks:
        sys.exit('no <main> content in %s/%s/index.html' % (folder, name))
    p.blocks.append(['end', 'The latest version is at getfoxy.io/' + name])
    return p.blocks


def render(folder):
    lines = [BEGIN, 'var TEXTS = {']
    for name in PAGES:
        lines.append('  %s: {' % name)
        lines.append('    blocks: [')
        for b in read(folder, name):
            lines.append('      ' + json.dumps(b, ensure_ascii=False) + ',')
        lines.append('    ],')
        lines.append('  },')
    lines.append('};')
    lines.append(END)
    return '\n'.join(lines)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1:
        sys.exit(__doc__)
    made = render(args[0])
    with open(TARGET, encoding='utf8') as f:
        src = f.read()
    a, b = src.find(BEGIN), src.find(END)
    if a < 0 or b < 0:
        sys.exit('Web/foxy-legal.js has no BEGIN/END marks')
    now = src[a:b + len(END)]
    if '--check' in sys.argv:
        if now == made:
            print('ok    Web/foxy-legal.js matches the pages in ' + args[0])
            return
        print('FAIL  Web/foxy-legal.js differs from the pages in ' + args[0]
              + ': run python3 tools/legal-from-site.py ' + args[0])
        sys.exit(1)
    with open(TARGET, 'w', encoding='utf8') as f:
        f.write(src[:a] + made + src[b + len(END):])
    print('wrote the Terms and Privacy texts into Web/foxy-legal.js')


if __name__ == '__main__':
    main()
