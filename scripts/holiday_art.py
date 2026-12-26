"""Original layered paper-cut scenes. Render only trusted local artwork at build time."""
import base64
import json
import random
import subprocess


def star(x, y, size, color):
    return f'<path transform="translate({x} {y}) scale({size})" fill="{color}" d="M0 -1Q.1 -.1 1 0Q.1 .1 0 1Q-.1 .1 -1 0Q-.1 -.1 0 -1"/>'


def burst(x, y, radius):
    return ''.join(f'<path transform="translate({x} {y}) rotate({i*15}) scale({radius})" stroke="{color}" stroke-width=".025" stroke-dasharray=".12 .05 .4 .08 .03" d="M0 -.2V-1"/>'
                   for i, color in enumerate(['#ffdb89', '#ff9067', '#fff5d1']*8))


def lantern(x, y, size):
    return f'''<g transform="translate({x} {y}) scale({size})">
    <path stroke="#ffe09b" stroke-width="2" d="M0 0V-400"/>
    <path fill="#ffbd4a" d="M-16 -41H16V41H-16ZM-3 41H3L7 72H-7Z"/>
    <ellipse rx="46" ry="35" fill="#d02128"/><ellipse rx="33" ry="35" fill="#ff5429"/>
    <ellipse rx="16" ry="35" fill="#ff922e"/><path stroke="#ffdf78" stroke-width="4" d="M-25 -29H25M-25 29H25"/></g>'''


def scene(key):
    sky, horizon = {
        'new-year': ('#091737', '#305b9f'), 'spring-festival': ('#8e1017', '#ed4220'),
        'lantern': ('#281431', '#ab3644'), 'qingming': ('#b3d2d0', '#fbf8ea'),
        'labor-day': ('#d7351d', '#ee6333'), 'dragon-boat': ('#90dcbc', '#f7f1b3'),
        'mid-autumn': ('#0d2247', '#435699'), 'national-day': ('#9f0d1f', '#fb6832'),
        'halloween': ('#20143d', '#764a87'), 'christmas': ('#073839', '#24807b')
    }[key]
    rand = random.Random(key)
    s = f'''<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="{sky}"/><stop offset="1" stop-color="{horizon}"/></linearGradient></defs>
    <rect width="1200" height="240" fill="url(#sky)"/>'''
    if key not in ('qingming','labor-day'):
        s += ''.join(star(rand.randrange(1200), rand.randrange(240), rand.choice([1,2,3,6]), '#ffedbb') for _ in range(125))
    if key in ('mid-autumn','halloween','lantern','qingming','dragon-boat'):
        s += '<circle cx="600" cy="114" r="105" fill="#fff5b8" opacity=".12"/><circle cx="600" cy="114" r="87" fill="#ffe29b"/>'
    if key in ('national-day','new-year','spring-festival'):
        s += burst(275,87,72)+burst(920,130,98)+burst(1010,41,36)
    if key == 'new-year':
        s += burst(598,111,113)+burst(469,150,54)+burst(738,58,49)
        for x in range(0,1200,21):
            h = rand.randint(12,58)
            s += f'<rect x="{x}" y="{240-h}" width="22" height="70" fill="#101f40"/><path stroke="#ffdb89" stroke-width="5" stroke-dasharray="3 5" d="M{x+7} {245-h}V238"/>'
    if key in ('qingming','national-day','mid-autumn'):
        colors = {'qingming':['#98bbb2','#608d86','#2d5555'], 'national-day':['#ffb33c','#d44021','#8c1320'], 'mid-autumn':['#6c78ae','#354882','#182e5d']}[key]
        for i, color in enumerate(colors):
            points = ' '.join(f'{x},{rand.randrange(62,157)+i*35+max(0,103-abs(600-x)//2)}' for x in range(0,1250,50))
            s += f'<polygon fill="{color}" points="0,240 {points} 1200,240"/>'
    if key == 'qingming':
        s += '<path fill="#d7e6da" d="M0 196Q600 172 1200 196V240H0Z"/><path fill="#244847" d="M510 186Q595 202 675 184L646 202H531ZM583 185V96Q607 133 635 182Z"/>'
        for x in range(0,1200,15):
            s += f'<path stroke="#fff" opacity=".55" d="M{x} {rand.randrange(210)}l-10 31"/>'
    if key == 'national-day':
        s += '<path fill="#ffdf86" d="M482 202H718L698 183H502ZM530 180H670V121H530ZM498 122Q560 118 600 62Q640 118 702 122L678 135H522Z"/><path stroke="#9b1821" stroke-width="10" stroke-dasharray="12 11" d="M542 158H662"/>'
        s += ''.join(star(x,y,r,'#ffd877') for x,y,r in [(600,39,20),(546,58,8),(654,58,8)])
    if key == 'mid-autumn':
        s += '''<g fill="#fffbdd"><circle cx="600" cy="175" r="45"/><circle cx="614" cy="120" r="31"/><ellipse cx="601" cy="81" rx="9" ry="39" transform="rotate(-20 601 81)"/><ellipse cx="618" cy="74" rx="9" ry="38"/><circle cx="558" cy="180" r="15"/></g><circle cx="627" cy="117" r="4" fill="#513343"/>'''
    if key in ('spring-festival','lantern'):
        for x in (120,355,845,1080):
            s += lantern(x,rand.randint(45,105),.85)
        if key == 'spring-festival':
            s += lantern(493,70,1.25)+lantern(707,70,1.25)+lantern(600,120,1.65)
        else:
            for x,y in [(557,145),(640,145),(600,136)]:
                s += f'<circle cx="{x}" cy="{y}" r="32" fill="#fff5dc" stroke="#f5d9bd" stroke-width="3"/>'
            s += '<path fill="#f43f32" stroke="#ffba4a" stroke-width="5" d="M498 149H702Q600 298 498 149Z"/>'
    if key == 'labor-day':
        s += ''.join(f'<path transform="rotate({a} 600 165)" fill="#f99852" d="M600 165L550 -500H650Z"/>' for a in range(0,360,18))
        s += '<circle cx="600" cy="139" r="87" fill="#ffda86"/><path fill="#63202a" d="M0 207H420V172L476 147V172L525 147V172L581 147V172H637L644 79H672L679 172H701L708 103H729L736 194H1200V240H0Z"/><path stroke="#ffd48b" stroke-width="14" stroke-dasharray="19 12" d="M442 195H672"/>'
    if key == 'dragon-boat':
        s += '<path fill="#087b70" d="M0 178Q300 140 600 181T1200 172V240H0Z"/><path fill="#13533e" stroke="#fed577" stroke-width="6" d="M409 119Q600 204 733 134L716 62L740 79L771 61L803 101L758 108Q735 230 478 186Z"/><circle cx="761" cy="87" r="5"/>'
        for x in (521,600,679):
            s += f'<g transform="translate({x} 131)"><path fill="#25864e" stroke="#125a49" stroke-width="4" d="M-39 12L0 -64L39 12Q0 51 -39 12Z"/><path fill="#c6df71" d="M-39 12L34 -1L0 27Z"/><path stroke="#fff1b0" stroke-width="5" d="M-29 -7L28 15"/></g>'
    if key == 'halloween':
        for x,y in [(427,83),(707,53),(819,146),(291,126)]:
            s += f'<path transform="translate({x} {y})" fill="#20132a" d="M-53 -10Q-24 -19 -9 0L-6 -12L0 -5L7 -12L10 0Q26 -20 53 -10Q32 -5 31 10Q14 5 0 24Q-14 5 -31 10Q-34 -5 -53 -10"/>'
        s += '<path stroke="#344637" stroke-width="15" d="M595 109L611 67"/><ellipse cx="600" cy="156" rx="99" ry="64" fill="#e4581c"/><ellipse cx="600" cy="156" rx="69" ry="69" fill="#ff8524"/><path fill="#331a3d" d="M544 148L562 119L582 148ZM618 148L638 119L656 148ZM545 165H580V176H594V165H655Q600 241 545 165"/>'
    if key == 'christmas':
        s += '<path fill="#e5faf9" d="M0 158Q280 237 590 195T1200 184V240H0Z"/>'
        for x,k in [(190,.9),(275,.6),(493,.55),(709,.7),(950,.85),(1012,.57),(600,1)]:
            s += f'<g transform="translate({x} 217) scale({k})"><path fill="#08413a" stroke="#acdfcf" stroke-width="4" d="M0 -183L-49 -108H-26L-72 -56H-44L-91 -5H91L44 -56H72L26 -108H49Z"/>'+star(0,-183,23,'#ffcf56')+'<path stroke="#ed554a" stroke-width="11" stroke-dasharray="11 22" d="M-43 -79L44 -62M-52 -14L55 -33"/></g>'
    return s


def render(holidays):
    images = {}
    for key, (_, _, palette, _) in holidays.items():
        art = scene(key)
        for name, view, w, h in [('banner','0 0 1200 240',1200,240), ('preview','360 0 480 240',360,180), ('background','0 0 80 80',80,80)]:
            body = art if name != 'background' else '<g opacity=".085">'+star(40,40,5,palette.split()[3])+'</g>'
            svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{view}">{body}</svg>'
            images[key+'/'+name] = base64.b64encode(svg.encode()).decode()
    renderer = """
    const sharp = require('sharp');
    const images = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    Promise.all(Object.keys(images).map(async key => {
      const png = await sharp(Buffer.from(images[key], 'base64')).png({palette:true}).toBuffer();
      images[key] = png.toString('base64');
    })).then(async () => {
      const tiles = Object.keys(images).filter(key => key.endsWith('/preview')).map((key, i) => ({
        input: Buffer.from(images[key], 'base64'), left: (i % 2) * 360, top: Math.floor(i / 2) * 180
      }));
      const sheet = sharp({create: {width:720, height:Math.ceil(tiles.length / 2) * 180, channels:3, background:'white'}});
      images.sheet = (await sheet.composite(tiles).png().toBuffer()).toString('base64');
      process.stdout.write(JSON.stringify(images));
    });
    """
    output = subprocess.check_output(['node','-e',renderer], input=json.dumps(images).encode())
    return {key: base64.b64decode(value) for key,value in json.loads(output).items()}
