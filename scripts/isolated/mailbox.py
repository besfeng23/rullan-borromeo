"""Disposable GoTrue SMTP sink. Only the local test harness reads these files."""

import asyncio
import hashlib
import html
import os
import re
import tempfile
from email import message_from_bytes, policy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


def mailbox():
    cluster = Path(os.environ["QA_CLUSTER"]).resolve(strict=True)
    path = Path(os.environ["QA_MAILBOX"])
    if (os.getenv("VERCEL") or cluster.name != "db"
            or not re.fullmatch(r"rehearsal\.[A-Za-z0-9]+", cluster.parent.name)
            or path.is_symlink() or path.resolve(strict=True) != cluster.parent / "mail"
            or not path.is_dir() or path.stat().st_uid != os.getuid()
            or path.stat().st_mode & 0o077):
        raise SystemExit("A private, disposable mailbox is required.")
    return path.resolve()


def save(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        tmp.write(value)
    os.replace(tmp.name, path)


def deliver(directory, recipient, raw):
    message = message_from_bytes(raw, policy=policy.default)
    body = message.get_body(preferencelist=("html", "plain")).get_content()
    match = re.search(r'href="(http://127\.0\.0\.1:19180/auth/v1/verify\?[^"]+)"', body)
    if not match:
        return False
    link = html.unescape(match[1])
    if len(link) > 4096 or not link.isascii() or not link.isprintable():
        return False
    params = parse_qs(urlsplit(link).query, max_num_fields=12)
    tokens = params.get("token", [])
    if len(tokens) != 1 or not re.fullmatch(r"[a-zA-Z0-9_-]{24,150}", tokens[0]):
        return False
    path = directory / hashlib.sha256(recipient.encode()).hexdigest()
    save(path.with_suffix(".link"), link)
    save(path, tokens[0])
    return True


async def smtp(reader, writer, directory):
    def reply(line):
        writer.write((line + "\r\n").encode("ascii"))

    reply("220 localhost ESMTP QA")
    sender = recipient = None
    try:
        while line := await asyncio.wait_for(reader.readline(), 10):
            command = line.decode("ascii").strip().lower()
            if command.startswith(("ehlo ", "helo ")):
                sender = recipient = None
                reply("250-localhost")
                reply("250 8BITMIME")
            elif command.startswith("mail from:") or command == "rset":
                sender, recipient = command != "rset", None
                reply("250 OK")
            elif command.startswith("rcpt to:"):
                match = re.fullmatch(r"rcpt to:\s*<([a-z0-9._+-]+@[a-z0-9.-]+\.(?:test|invalid))>", command)
                if not sender or recipient or not match:
                    sender = recipient = None
                    reply("550 Only one fictional recipient is allowed")
                else:
                    recipient = match[1]
                    reply("250 OK")
            elif command == "data" and recipient:
                reply("354 End with dot")
                raw = await asyncio.wait_for(reader.readuntil(b"\r\n.\r\n"), 10)
                ok = deliver(directory, recipient, raw)
                sender = recipient = None
                reply("250 Received" if ok else "550 Expected local verification")
            elif command == "quit":
                reply("221 Closing")
                break
            else:
                reply("503 Unsupported request")
            await writer.drain()
    except Exception:
        # Never emit mail, addresses, credentials or parser exceptions.
        pass
    finally:
        writer.close()


async def main():
    os.umask(0o077)
    directory = mailbox()
    server = await asyncio.start_server(
        lambda reader, writer: smtp(reader, writer, directory),
        "127.0.0.1", 54712, limit=65536,
    )
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
