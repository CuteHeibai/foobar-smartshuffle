"""QRC format reader. DES tables per FIPS 46-3, with QRC's two S-box changes.
Not for cryptographic use. Input and key use little-endian 32-bit halves.
"""
from functools import lru_cache
from struct import iter_unpack, pack

_BOXES = (
    "e4d12fb83a6c5907" "0f74e2d1a6cb9538" "41e8d62bfc973a50" "fc8249175b3ea06d",
    "f18e6b34972dc05a" "3d47f28fc01a69b5" "0e7ba4d158c6932f" "d8a13f42b67c05e9",
    "a09e63f51dc7b428" "d709346a285ecbf1" "d6498f30b12c5ae7" "1ad069874fe3b52c",
    "7de3069a1285bc4f" "d8b56f03472c1ae9" "a690cb7df13e5284" "3f06aad8945bc72e",
    "2c417ab6853fd0e9" "eb2c47d150fa3986" "421bad78f9c5630e" "b8c71e2d6f09a453",
    "c1af92680d34e75b" "af427c9561de0b38" "9ef528c3704a1db6" "432c95fabe17608d",
    "4b2ef08d3c975a61" "d0b7491ae35c2f86" "14bdc37eaf680592" "6bd814a7950fe23c",
    "d2846fb1a93e50c7" "1fd8a374c56b0e92" "7b419ce206adf358" "21e74a8dfc90356b",
)
_IP = tuple(n-8*i for n in (58,60,62,64,57,59,61,63) for i in range(8))
_FP = tuple(_IP.index(i)+1 for i in range(1,65))
_P = (16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25)
_PC1 = (57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,
        63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4)
_PC2 = (14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,
        41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32)


def _permute(x,width,table):
    out=0
    for bit in table:
        out=(out<<1)|((x>>(width-bit))&1)
    return out


def _schedule(key):
    c,d=divmod(_permute(key,64,_PC1),1<<28)
    for n in (1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1):
        c=((c<<n)|(c>>(28-n)))&0xfffffff
        d=((d<<n)|(d>>(28-n)))&0xfffffff
        # QRC indexes the right 28 bits of PC-2 one position later, with zero padding.
        yield _permute((c<<28)|((d<<1)&0xfffffff),56,_PC2)


@lru_cache(maxsize=1)
def _tables():
    boxes=[]
    for i,box in enumerate(_BOXES):
        row=[]
        for v in range(64):
            idx=(v&32)|((v&1)<<4)|((v>>1)&15)
            row.append(_permute(int(box[idx],16)<<(28-4*i),32,_P))
        boxes.append(row)
    k1,k2,k3=[list(_schedule((a<<32)|b)) for a,b in iter_unpack("<II",b"!@#)(*$%123ZXC!@!@#)(NHL")]
    rounds=[]
    for group in (k3[::-1],k2,k1[::-1]):
        rounds.append([[tuple(row[v^((key>>(42-6*i))&63)] for v in range(64))
                        for i,row in enumerate(boxes)] for key in group])
    return rounds


def decode(data):
    result=bytearray()
    rounds=_tables()
    for a,b in iter_unpack("<II",data):
        left,right=divmod(_permute((a<<32)|b,64,_IP),1<<32)
        for group in rounds:
            for s in group:
                x=(right<<1)|(right>>31)|((right&1)<<33)
                f=(s[0][x>>28&63]^s[1][x>>24&63]^s[2][x>>20&63]^s[3][x>>16&63]^
                   s[4][x>>12&63]^s[5][x>>8&63]^s[6][x>>4&63]^s[7][x&63])
                left,right=right,left^f
            left,right=right,left
        result.extend(pack("<II",*divmod(_permute((left<<32)|right,64,_FP),1<<32)))
    return bytes(result)
