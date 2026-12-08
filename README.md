<div align="center">

# 📺 VibeTV

**Digital signage for TVs: playlists, ticker, clock and logo overlays, tuned for LG webOS**

[🌐 vibetv.thebitcoindistrict.com](https://vibetv.thebitcoindistrict.com) · [🧪 Test copy](https://vibetv-4ux.pages.dev)

<img src="public/og-image.png" alt="VibeTV, digital signage player" width="640">

</div>

---

## 👋 What it is

VibeTV turns any screen with a browser into a sign. You build a playlist of slides (images, videos, YouTube clips, web pages, text) in a small control room, and the TV plays them in a loop at a public address such as `/s/duna`. No app to install on the TV and no login on the TV side.

It is built for the Bitcoin District venues in Próspera, Roatán, and tuned for the LG webOS TVs there: it skips broken media silently, preloads the next slide, keeps the TV awake, and has light "player modes" for older TV browsers.

## 🧭 What you can do

- 🖥️ **Screens.** One playlist per screen, each with its own address.
- 🎞️ **Slides.** Images, videos, YouTube, web pages (with a screenshot fallback when a page refuses to be embedded) and plain text.
- 📰 **Overlays.** A scrolling ticker, a clock (optionally with the Bitcoin block height), a logo and a progress ribbon around the screen.
- 🎛️ **Player modes.** `tv_safe`, `lite`, `minimal`, `balanced`, `full`, chosen per screen or with `?mode=` in the address.
- 🧪 **TV self-test.** `/s/<slug>/test` cycles the player modes on a real TV and records what worked.
- 🔌 **API and MCP.** Control screens from scripts or an AI assistant with an API key.

## 🔑 Who can change what

Anyone can watch a screen. Only signed-in owners can change screens, slides and media. Sign-in is an emailed one-time link, or an admin password for the owner.

## 🙌 How to help

Found a bug, or a TV model that misbehaves? [Open an issue](https://github.com/itstomekk/vibetv/issues). Pull requests are welcome.

Build, API, database and deploy notes are in [DEVELOPMENT.md](DEVELOPMENT.md). Agent notes are in [AGENTS.md](AGENTS.md).

## 🤝 Related

- 🏘️ [Bitcoin District Próspera](https://thebitcoindistrict.com)
- 📅 [Próspera events](https://prospera.events)

## 📄 License

MIT, see [LICENSE](LICENSE).
