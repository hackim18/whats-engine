import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  type WASocket,
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import qrcode from 'qrcode-terminal'

const logger = pino({ level: process.env.LOG_LEVEL ?? 'warn' })

async function startBot(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')
  const { version, isLatest } = await fetchLatestBaileysVersion()
  console.log(`[info] Baileys version: ${version.join('.')} (latest: ${isLatest})`)

  const sock: WASocket = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false,
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update

    if (qr) {
      console.log('\nScan QR berikut dari WhatsApp di HP Anda:')
      console.log('(WhatsApp -> Settings -> Linked Devices -> Link a Device)\n')
      qrcode.generate(qr, { small: true })
    }

    if (connection === 'open') {
      console.log('[ok] Bot terhubung ke WhatsApp')
    }

    if (connection === 'close') {
      const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut

      console.log(`[warn] Koneksi terputus (code=${statusCode}): ${lastDisconnect?.error?.message}`)

      if (shouldReconnect) {
        console.log('[info] Mencoba reconnect...')
        startBot().catch((err) => console.error('[fatal] reconnect gagal:', err))
      } else {
        console.log('[stop] Sesi logout. Hapus folder auth_info_baileys/ lalu jalankan ulang.')
        process.exit(0)
      }
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return

    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue

      const from = msg.key.remoteJid
      if (!from) continue

      const text =
        msg.message.conversation ??
        msg.message.extendedTextMessage?.text ??
        ''

      const sender = msg.pushName ?? from
      console.log(`[msg] ${sender} (${from}): ${text}`)

      if (text) {
        await sock.sendMessage(from, { text: `Echo: ${text}` })
      }
    }
  })
}

startBot().catch((err) => {
  console.error('[fatal] gagal start bot:', err)
  process.exit(1)
})
