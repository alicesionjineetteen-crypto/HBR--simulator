"""共鳴アビリティ一覧.txt → src/data/resonance.json。使い方: python3 scripts/resonance.py <txt>"""
import json, re, sys
body = re.split(r'\n-+\n3\. ', open(sys.argv[1], encoding='utf-8').read())[0]
styles_part, units_part = re.split(r'\n-+\n2\. ', body)
out = []
for scope, part in (('style', styles_part), ('unit', units_part)):
    for block in part.split('\n■ ')[1:]:
        lines = block.strip().split('\n')
        levels = [m.group(1) for l in lines if (m := re.match(r'【(?:無凸|\d凸)】：(.*)', l))]
        name = next(l.split('：', 1)[1] for l in lines if l.startswith('アビリティ名'))
        rec = {'scope': scope, 'name': name, 'levels': levels}
        if scope == 'style':
            rec['style'], rec['character'] = lines[0].rsplit(' / ', 1)
        else:
            rec['unit'] = lines[0].removesuffix('部隊')
            rec['holders'] = [l.strip().lstrip('・') for l in lines if l.strip().startswith('・')]
        assert len(levels) == 5, lines[0]
        out.append(rec)
json.dump(out, open('src/data/resonance.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len([x for x in out if x['scope'] == 'style']), len([x for x in out if x['scope'] == 'unit']))
