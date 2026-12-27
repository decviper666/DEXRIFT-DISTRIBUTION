import base64,hashlib,json,pathlib,sys
sha=lambda x:hashlib.sha256(x).hexdigest()
d=json.loads(pathlib.Path(__file__).with_name('delta.json').read_text())
old=pathlib.Path(sys.argv[1]).read_bytes()
assert sha(old)==d['priorSha256']
parts=[]
for p in d['parts']:
 if 'literal' in p:parts.append(base64.b64decode(p['literal'],validate=True))
 else:
  off,n=p['copy'];assert 0<=off<=len(old) and 0<=n<=len(old)-off
  parts.append(old[off:off+n])
new=b''.join(parts)
assert len(new)==d['size'] and sha(new)==d['sha256']
pathlib.Path(sys.argv[2]).write_bytes(new)
print(len(new),sha(new))
