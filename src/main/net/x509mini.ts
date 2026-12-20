import crypto from 'node:crypto'

/**
 * Minimal X.509 v3 certificate builder on top of `node:crypto`.
 *
 * Only what the local relay needs is supported: ECDSA P-256 keys, SHA-256
 * signatures, a CN-only name and a handful of standard extensions. Producing
 * the DER by hand keeps the trust path fully inside this file — no third-party
 * code sits between "the key we generated" and "the certificate Chromium sees".
 */

// ── DER primitives ───────────────────────────────────────────────────────────

const lengthBytes = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  let v = n
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const content = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), lengthBytes(content.length), content])
}

const encodeOid = (dotted: string): Buffer => {
  const arcs = dotted.split('.').map(Number)
  const body: number[] = [40 * arcs[0] + arcs[1]]
  for (const arc of arcs.slice(2)) {
    const stack: number[] = [arc & 0x7f]
    let v = arc >> 7
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80)
      v >>= 7
    }
    body.push(...stack)
  }
  return tlv(0x06, Buffer.from(body))
}

const der = {
  seq: (...p: Buffer[]): Buffer => tlv(0x30, ...p),
  set: (...p: Buffer[]): Buffer => tlv(0x31, ...p),
  int: (n: number): Buffer => {
    if (n === 0) return tlv(0x02, Buffer.from([0]))
    let big = Buffer.alloc(4)
    big.writeUInt32BE(n >>> 0)
    while (big.length > 1 && big[0] === 0) big = big.subarray(1)
    if (big[0] & 0x80) big = Buffer.concat([Buffer.from([0]), big])
    return tlv(0x02, big)
  },
  oid: encodeOid,
  utf8: (s: string): Buffer => tlv(0x0c, Buffer.from(s, 'utf8')),
  ia5: (s: string): Buffer => tlv(0x16, Buffer.from(s, 'latin1')),
  utctime: (d: Date): Buffer => {
    const p = (n: number): string => String(n).padStart(2, '0')
    const s =
      `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
      `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
    return tlv(0x17, Buffer.from(s, 'ascii'))
  },
  bool: (v: boolean): Buffer => tlv(0x01, Buffer.from([v ? 0xff : 0x00])),
  octet: (b: Buffer): Buffer => tlv(0x04, b),
  bitstring: (bits: number[]): Buffer => {
    const highest = Math.max(...bits)
    const bytes = new Uint8Array(Math.floor(highest / 8) + 1)
    for (const bit of bits) bytes[Math.floor(bit / 8)] |= 0x80 >> (bit % 8)
    return tlv(0x03, Buffer.from([7 - (highest % 8), ...bytes]))
  },
  bitstringRaw: (b: Buffer): Buffer => tlv(0x03, Buffer.concat([Buffer.from([0]), b])),
  ctx: (n: number, ...p: Buffer[]): Buffer => tlv(0xa0 | n, ...p)
}

/** One TLV inside a constructed value: tag plus the full encoded span. */
interface DerNode {
  tag: number
  /** Whole element, header included. */
  all: Buffer
  /** Payload only. */
  content: Buffer
}

/** Direct children of a constructed DER value (given with its header). */
function derChildren(element: Buffer): DerNode[] {
  const out: DerNode[] = []
  let i = 0
  while (i < element.length) {
    const tag = element[i]
    let len = element[i + 1]
    let header = 2
    if (len & 0x80) {
      const n = len & 0x7f
      len = 0
      for (let k = 0; k < n; k++) len = len * 256 + element[i + 2 + k]
      header = 2 + n
    }
    out.push({ tag, all: element.subarray(i, i + header + len), content: element.subarray(i + header, i + header + len) })
    i += header + len
  }
  return out
}

const OIDS = {
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  extendedKeyUsage: '2.5.29.37',
  subjectKeyId: '2.5.29.14',
  authorityKeyId: '2.5.29.35',
  serverAuth: '1.3.6.1.5.5.7.3.1'
}

const KU = { digitalSignature: 0, keyCertSign: 5, crlSign: 6 }

const extension = (id: string, critical: boolean, value: Buffer): Buffer =>
  der.seq(encodeOid(id), ...(critical ? [der.bool(true)] : []), der.octet(value))

// Name ::= SEQUENCE OF RelativeDistinguishedName (each a SET OF AttributeTypeAndValue)
const name = (cn: string): Buffer => der.seq(der.set(der.seq(encodeOid(OIDS.commonName), der.utf8(cn))))

const spkiDer = (key: crypto.KeyObject): Buffer => key.export({ type: 'spki', format: 'der' }) as Buffer
const keyIdentifier = (spki: Buffer): Buffer => crypto.createHash('sha1').update(spki).digest()

const pemBlock = (label: string, derBuf: Buffer): string =>
  `-----BEGIN ${label}-----\n${derBuf.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`

function assemble(
  subject: Buffer,
  issuer: Buffer,
  publicKey: crypto.KeyObject,
  sign: (tbs: Buffer) => Buffer,
  extensions: Buffer[],
  notAfter: Date
): Buffer {
  const tbs = der.seq(
    der.ctx(0, der.int(2)),
    tlv(0x02, positiveSerial()),
    der.seq(encodeOid(OIDS.ecdsaWithSha256)),
    issuer,
    der.seq(der.utctime(new Date(Date.now() - 24 * 3600_000)), der.utctime(notAfter)),
    subject,
    spkiDer(publicKey),
    der.ctx(3, der.seq(...extensions))
  )
  return der.seq(tbs, der.seq(encodeOid(OIDS.ecdsaWithSha256)), der.bitstringRaw(sign(tbs)))
}

// ── Public API ───────────────────────────────────────────────────────────────

export interface KeyPairPem {
  privateKeyPem: string
  publicKeyPem: string
}

export type KeyPair = { privateKey: crypto.KeyObject; publicKey: crypto.KeyObject }

export function generateKeyPair(): KeyPair {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { privateKey, publicKey }
}

export function toPem(pair: KeyPair): KeyPairPem {
  return {
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  }
}

export function fromPem(pem: KeyPairPem): KeyPair {
  return { privateKey: crypto.createPrivateKey(pem.privateKeyPem), publicKey: crypto.createPublicKey(pem.publicKeyPem) }
}

const TEN_YEARS = 3650 * 24 * 3600_000

/** Self-signed CA certificate. Returns everything needed to persist and reuse it. */
export function createCa(): { pair: KeyPair; pairPem: KeyPairPem; certDer: Buffer; certPem: string } {
  const pair = generateKeyPair()
  const self = name('Anomaly Archive Local Relay CA')
  const certDer = assemble(
    self,
    self,
    pair.publicKey,
    (tbs) => crypto.sign('sha256', tbs, pair.privateKey),
    [
      extension(OIDS.basicConstraints, true, der.seq(der.bool(true))),
      extension(OIDS.keyUsage, true, der.bitstring([KU.digitalSignature, KU.keyCertSign, KU.crlSign])),
      extension(OIDS.subjectKeyId, false, der.octet(keyIdentifier(spkiDer(pair.publicKey))))
    ],
    new Date(Date.now() + TEN_YEARS)
  )
  return { pair, pairPem: toPem(pair), certDer, certPem: pemBlock('CERTIFICATE', certDer) }
}

/** Random 128-bit serial number with the sign bit cleared (X.509 serials are positive). */
function positiveSerial(): Buffer {
  const serial = crypto.randomBytes(16)
  serial[0] = (serial[0] & 0x7f) | 0x40
  return serial
}

/** The issuer Name field of a DER certificate, ready to be copied into a leaf. */
function issuerNameOf(certDer: Buffer): Buffer {
  const [tbs] = derChildren(derChildren(certDer)[0].content)
  const fields = derChildren(tbs.content)
  // [0] version, serialNumber, signature, issuer — the issuer is the 4th element.
  return fields[3].all
}

/**
 * Leaf certificate for one host name, signed by `ca`. The leaf key is shared,
 * so issuing a certificate is a single signature operation.
 */
export function createLeaf(
  host: string,
  ca: { privateKey: crypto.KeyObject; certDer: Buffer },
  leafKey: KeyPair,
  validDays = 7
): { certDer: Buffer; certPem: string } {
  const leafSpki = spkiDer(leafKey.publicKey)
  const certDer = assemble(
    name(host),
    issuerNameOf(ca.certDer),
    leafKey.publicKey,
    (tbs) => crypto.sign('sha256', tbs, ca.privateKey),
    [
      extension(OIDS.basicConstraints, true, der.seq()),
      extension(OIDS.keyUsage, true, der.bitstring([KU.digitalSignature])),
      extension(OIDS.extendedKeyUsage, false, der.seq(encodeOid(OIDS.serverAuth))),
      // GeneralName dNSName is [2] IMPLICIT IA5String — not a plain IA5String.
      extension(OIDS.subjectAltName, false, der.seq(tlv(0x82, Buffer.from(host, 'latin1')))),
      extension(OIDS.subjectKeyId, false, der.octet(keyIdentifier(leafSpki))),
      // AuthorityKeyIdentifier ::= SEQUENCE { [0] IMPLICIT keyIdentifier }
      extension(
        OIDS.authorityKeyId,
        false,
        der.seq(tlv(0x80, keyIdentifier(spkiDer(new crypto.X509Certificate(ca.certDer).publicKey))))
      )
    ],
    new Date(Date.now() + validDays * 24 * 3600_000)
  )
  return { certDer, certPem: pemBlock('CERTIFICATE', certDer) }
}
