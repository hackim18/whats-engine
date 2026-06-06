import readline from 'node:readline'
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  type WASocket,
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import qrcode from 'qrcode-terminal'

const logger = pino({ level: process.env.LOG_LEVEL ?? 'silent' })

let currentSock: WASocket | null = null
let cliStarted = false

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
  currentSock = sock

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
      if (!cliStarted) {
        cliStarted = true
        startCli()
      }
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

function toJid(digits: string): string {
  return `${digits}@s.whatsapp.net`
}

function printHelp(): void {
  console.log(`
Command tersedia:
  send <nomor> <pesan>   Kirim pesan ke nomor (format: 628xxx, tanpa +)
  help                   Tampilkan daftar command
  quit | exit            Keluar dari bot
`)
}

async function handleSend(number: string, message: string): Promise<void> {
  if (!currentSock) {
    console.log('[err] bot belum terhubung')
    return
  }
  const digits = number.replace(/\D/g, '')
  if (digits.length < 8) {
    console.log(`[err] nomor tidak valid: "${number}" (minimal 8 digit, format internasional tanpa +)`)
    return
  }
  const jid = toJid(digits)
  try {
    const result = await currentSock.sendMessage(jid, { text: message })
    console.log(`[ok] terkirim ke ${digits} (id=${result?.key.id})`)
  } catch (err) {
    console.log(`[err] gagal kirim: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function startCli(): void {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '> ',
  })

  console.log('\n[cli] Ketik command. "help" untuk daftar command.')
  rl.prompt()

  rl.on('line', async (line) => {
    const trimmed = line.trim()
    if (!trimmed) {
      rl.prompt()
      return
    }

    const spaceIdx = trimmed.indexOf(' ')
    const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase()
    const argsStr = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim()

    switch (cmd) {
      case 'help':
        printHelp()
        break
      case 'send': {
        const nextSpace = argsStr.indexOf(' ')
        if (nextSpace === -1) {
          console.log('[err] usage: send <nomor> <pesan>')
          break
        }
        const number = argsStr.slice(0, nextSpace)
        const message = argsStr.slice(nextSpace + 1).trim()
        if (!message) {
          console.log('[err] usage: send <nomor> <pesan>')
          break
        }
        await handleSend(number, message)
        break
      }
      case 'quit':
      case 'exit':
        console.log('[info] keluar...')
        rl.close()
        process.exit(0)
      default:
        console.log(`[err] command tidak dikenal: "${cmd}". Ketik 'help' untuk daftar command.`)
    }

    rl.prompt()
  })

  rl.on('close', () => {
    console.log('\n[info] CLI ditutup')
  })
}

startBot().catch((err) => {
  console.error('[fatal] gagal start bot:', err)
  process.exit(1)
})
