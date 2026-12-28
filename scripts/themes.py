"""Generate portable sample theme archives with a miniature ticket preview."""
import json, struct, zlib, zipfile
from pathlib import Path
from holiday_art import render

root = Path(__file__).resolve().parents[1]/'web/public/themes'
holidays = json.loads((root/'holidays.json').read_text())
art = render(holidays)
(root.parents[2]/'docs/holidays.png').write_bytes(art['sheet'])


def preview(colors):
    paper, ink, surface, accent, line, muted = [bytes.fromhex(c[1:]) for c in colors]
    def pixel(x, y):
        if x < 18 or x > 301 or y < 16 or y > 142:
            return paper
        if min((x - 18)**2, (x - 301)**2) + (y - 98)**2 < 64:
            return paper
        if y < 23 or (36 < x < 110 and 111 < y < 131):
            return accent
        if y == 98 and x % 8 < 4:
            return line
        if 36 < x < 156 and 44 < y < 60:
            return ink
        if 36 < x < 186 and 72 < y < 77:
            return muted
        if (x - 253)**2 + (y - 59)**2 < 24**2:
            return accent if (x - 253)**2 + (y - 59)**2 > 16**2 else paper
        return surface
    def chunk(tag, body):
        return struct.pack('>I',len(body))+tag+body+struct.pack('>I',zlib.crc32(tag+body))
    data = b''.join(b'\0'+b''.join(pixel(x,y) for x in range(320)) for y in range(160))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',320,160,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(data))+chunk(b'IEND',b'')


for ident, name, palette, variant, animation in [
    ('lagoon','海风票根','#eafaf7 #103643 #ffffff #066c70 #94c6c5 #426267','normal','rise'),
    ('classic','Lucky Classic','#f2f5f9 #131a2a #ffffff #c43b1d #d9e0ec #56637a','normal','rise'),
    ('midnight','午夜星空','#10162c #fff3cd #202945 #ffcc66 #485576 #c4cde3','reverse','float'),
    ('festival','节日红包','#fff3de #621421 #fffdf4 #bf1730 #e8b574 #894f40','stack','pop')]+[
    (key, holiday+' · '+title, palette, 'normal', animation)
    for key,(holiday,title,palette,animation) in holidays.items()
]:
    layouts={page:'layouts/'+page+'.json' for page in ('home','lottery','login','profile')}
    colors=palette.split()
    with zipfile.ZipFile(root/(ident+'.zip'),'w',zipfile.ZIP_DEFLATED) as z:
        def write(path,obj):
            info=zipfile.ZipInfo(path)
            z.writestr(info,json.dumps(obj,ensure_ascii=False,indent=2) if isinstance(obj,dict) else obj,compress_type=zipfile.ZIP_DEFLATED)
        write('theme.json',dict(id=ident,name=name,author='NewapiLucky',version='1.0.0',themeApiVersion=1,layouts=layouts,settings='settings.json',styles='styles.css',preview='preview.png',**(dict(banner='banner.png',background='background.png') if ident in holidays else {})))
        if ident in holidays:
            for image in ('preview','banner','background'):
                write(image+'.png', art[ident+'/'+image])
        else:
            write('preview.png',preview(colors))
        write('settings.json',dict(zip(('paper','ink','surface','accent','line','muted'),colors),animation=animation,font='sans' if ident=='midnight' else 'serif'))
        write('styles.css','.ticket { border-radius: 16px; border-color: '+colors[4]+'; }')
        for path in layouts.values():
            layout=dict(variant=variant)
            if ident=='lagoon' and path==layouts['lottery']:
                layout['order']=['reveal','reward','rules','prizes','winners','proof']
            write(path,layout)
