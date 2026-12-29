"""Refresh the approved public Wathik help snapshot (Python stdlib + installed curl).
Run explicitly from repo root: python agent-v3/import-corpus.py
No credentials, cookies, redirects, images, or non-Wathik requests. Review diff before release.
"""
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
import json
import re
import subprocess

ORIGIN = 'https://wathik.com'
INDEX = ORIGIN + '/help/'
ARTICLE_PATH = re.compile(r'/help/(?!categories/|search(?:/|$))[a-z0-9-]+/[a-z0-9-]+/?$')
CATEGORY_PATH = re.compile(r'/help/categories/[a-z0-9-]+/?$')
VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
BLOCK = set('article section h1 h2 h3 h4 h5 h6 p div li dt dd ol ul blockquote table tr td th br hr'.split())
EXCLUDE = set('figure figcaption script style svg nav dialog button iframe noscript pre code'.split())
MAX_TEXT = 4500
EXPECTED = 71

def public_url(base, href, pattern):
    if not isinstance(href, str):
        return None
    url = urlsplit(urljoin(base, href))
    if url.scheme != 'https' or url.netloc != 'wathik.com' or url.query or not pattern.fullmatch(url.path):
        return None
    return ORIGIN + url.path.rstrip('/')

def fetch(url):
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc != 'wathik.com' or parts.query or parts.fragment:
        raise ValueError('unapproved origin')
    # No -L; validate parsed article/index content and reject redirects.
    data = subprocess.check_output(['curl.exe' if __import__('os').name == 'nt' else 'curl',
        '--silent','--show-error','--fail','--max-time','40','--retry','1',
        '--proto','=https','--max-filesize','2000000',
        '--write-out','\n%{http_code}', url])
    body, code = data.rsplit(b'\n',1)
    if code != b'200':
        raise ValueError(f'HTTP {code.decode()}')
    return body.decode('utf-8')

def clean(text):
    text = re.sub(r'\s+', ' ', text).strip()
    text = re.sub(r'\s*\(\s*\)', '', text)
    # Omit any email addresses/long identifiers (including sample phone numbers).
    text = re.sub(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}', '[بيانات محجوبة]', text)
    text = re.sub(r'(?<!\w)\+?\d(?:[ .()-]?\d){6,}(?!\w)', '[بيانات محجوبة]', text)
    text = re.sub(r'https?://\S+', '', text).strip()
    return text

class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.links = []
        self.title = ''
        self.lead = ''
        self.category = ''
        self.blocks = []
        self.buf = []
        self.kind = 'body'
    def state(self):
        return self.stack[-1][1:] if self.stack else (False, False, False, None)
    def flush(self):
        t = clean(''.join(self.buf))
        if t and not re.fullmatch(r'\d+',t):
            self.blocks.append((self.kind, t))
        self.buf = []
        self.kind = 'body'
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        main, article, skip, header = self.state()
        main = main or tag == 'main'
        article = article or tag == 'article'
        skip = skip or tag in EXCLUDE or a.get('aria-hidden') == 'true' or 'hidden' in a
        if main and not skip and tag == 'a' and a.get('href'):
            self.links.append(a['href'])
        if main and not article and not skip:
            classes=a.get('class','').split()
            if tag=='h1': header='title'
            elif tag=='p' and 'help-lead' in classes: header='lead'
            elif tag=='p' and 'eyebrow' in classes: header='category'
        if article and not skip and tag in BLOCK:
            self.flush()
            if tag in ('h2','h3','dt','dd'): self.kind=tag
        if tag not in VOID:
            self.stack.append((tag,main,article,skip,header))
    def handle_endtag(self, tag):
        main,article,skip,header=self.state()
        if article and not skip and tag in BLOCK: self.flush()
        for i in range(len(self.stack)-1,-1,-1):
            if self.stack[i][0]==tag:
                self.stack=self.stack[:i]
                break
    def handle_data(self,data):
        main,article,skip,header=self.state()
        if skip: return
        if article:
            self.buf.append(data)
        elif main and header:
            setattr(self,header,getattr(self,header)+data)

def parse(body):
    p = Page()
    p.feed(body)
    p.flush()
    return p

def parse_article(url):
    p = parse(fetch(url))
    title = clean(p.title)
    if not title or not p.blocks:
        raise ValueError('missing official title/article body')
    seen=set()
    groups=[]
    group=[]
    for k,t in p.blocks:
        if k=='h2' and group:
            groups.append(group);group=[]
        if k=='dt': t=t+':'
        if t in seen: continue
        # Ignore redundant "before start" paragraph when the prep section already
        # contains the access/permission details. Keep all distinct warnings.
        if re.match(r'^قبل البدء\s*[:：]',t) and any(t.split(':',1)[-1].strip()==v.strip() for v in seen):continue
        seen.add(t)
        group.append((k,t))
    if group: groups.append(group)
    # Keep preparation, steps, expected result and warnings. Entire articles are
    # normally well below the cap; longer ones retain high priority sections,
    # never cut inside a line/factual sentence.
    lead=clean(p.lead)
    all_blocks=[(k,t) for g in groups for k,t in g]
    text_lines=[]
    if lead and lead not in seen:text_lines.append(lead)
    def fits(lines,value):
        return len('\n'.join(lines+[value]))<=MAX_TEXT
    remainder=all_blocks
    full='\n'.join(text_lines+[v for _,v in remainder])
    if len(full)>MAX_TEXT:
        warning_groups=[g for g in groups if any(k=='h2' and ('تنبيه' in v or 'تنبيهات' in v or 'النتيجة' in v) for k,v in g)]
        tail=[v for g in warning_groups for _,v in g]
        reserve=len('\n'.join(tail))+1
        for g in groups:
            if g in warning_groups:continue
            for k,v in g:
                if len('\n'.join(text_lines+[v]))+reserve<=MAX_TEXT:text_lines.append(v)
        for v in tail:
            if fits(text_lines,v):text_lines.append(v)
        text_lines.append('للتفاصيل الكاملة راجع المقال الرسمي.')
        if len('\n'.join(text_lines))>MAX_TEXT:text_lines.pop()
    else:text_lines.extend(v for _,v in remainder)
    text='\n'.join(text_lines)
    headings=[v for k,v in all_blocks if k=='h3']
    keywords=' '.join(dict.fromkeys([title,clean(p.category),*headings])).strip()
    if len(keywords)>240: keywords=keywords[:240].rsplit(' ',1)[0]
    if not 40<=len(text)<=MAX_TEXT:raise ValueError('invalid content size')
    return {'title':title[:140],'url':url,'keywords':keywords,'text':text,'approved':True}

def main():
    index=parse(fetch(INDEX))
    links={public_url(INDEX,h,ARTICLE_PATH) for h in index.links}-{None}
    categories=sorted({public_url(INDEX,h,CATEGORY_PATH) for h in index.links}-{None})
    for url in categories:
        p=parse(fetch(url))
        links|={public_url(url,h,ARTICLE_PATH) for h in p.links}-{None}
    if len(links)!=EXPECTED:
        raise ValueError(f'index/category count changed: {len(links)} (expected {EXPECTED}); review before import')
    print(f'{len(categories)} visible categories; {len(links)} articles',flush=True)
    articles=[]
    failures=[]
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures=[(url,pool.submit(parse_article,url)) for url in sorted(links)]
        for url,future in futures:
            try:articles.append(future.result())
            except Exception as exc:failures.append((url,str(exc)))
    if failures:raise RuntimeError(f'Incomplete snapshot: {failures}')
    path=Path(__file__).with_name('corpus.json')
    data={'version':1,'sources':articles}
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f'Imported {len(articles)} official articles; maximum {max(len(a["text"]) for a in articles)} characters',flush=True)
if __name__=='__main__':main()
