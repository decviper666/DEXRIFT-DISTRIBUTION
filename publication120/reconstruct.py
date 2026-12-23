import base64,hashlib,json,pathlib,zipfile,zlib,sys
def sha(x):return hashlib.sha256(x).hexdigest()
old=pathlib.Path(sys.argv[1]).read_bytes()
assert sha(old)=='babca1b33532f756a388fd825f5b5921367d13c746133d56c5e847a12f1df8b1'
z=zipfile.ZipFile(sys.argv[1])
src=pathlib.Path(__file__).parent
segments=[]
for f in sorted(src.glob('parts-*.json')):
 for p in json.loads(f.read_text()):
  if 'literal' in p:segments.append(base64.b64decode(p['literal'],validate=True))
  elif 'copy' in p:
   offset,n=p['copy'];assert 0<=offset<=len(old) and 0<=n<=len(old)-offset;segments.append(old[offset:offset+n])
  elif 'deflateExe' in p:
   raw=bytearray(z.read('DEXRIFT-HUB.exe'))
   for i,b in p['deflateExe']:raw[i]=b
   assert sha(raw)==p['rawSha256']
   c=zlib.compressobj(6,zlib.DEFLATED,-15);compressed=c.compress(raw)+c.flush()
   assert sha(compressed)==p['sha256'];segments.append(compressed)
  else:raise ValueError('unknown segment')
b=b''.join(segments)
assert len(b)==34214631 and sha(b)=='f6ec5183ba4bca2560e7a178e94a06fa8459e8be803c169abe1d09a49638a0fe'
pathlib.Path(sys.argv[2]).write_bytes(b)
print('Exact Windows-qualified HUB 1.2.0:',len(b),sha(b))
