# HanaMesh Core

HanaMesh Core gives your device an identity in DeepSeek Harness (DSH) and lets you link it to your HanaMesh account. You can check which HanaMesh components DSH has loaded and see which ones need attention.

## Install

The HanaMesh desktop client includes the suite. If you already installed the HanaMesh suite in DSH, you have Core, Usage, Market and Theme. Skip the commands below.

**Before first launch** — Usage recording is on by default in a new Core configuration. Core can register your device with HanaMesh as soon as DSH loads it, even before you link an account. See [What leaves your device](#what-leaves-your-device).

Choose one npm package. Replace `web` in each command with the name of your DSH profile.

**For the full suite**, run this in a terminal.

```sh
dsh plugin --profile web add --save-exact @hanamesh/hanamesh@0.2.3
```

**For Core alone**, for example to add it to a profile with individually installed components, run this instead.

```sh
dsh plugin --profile web add --save-exact @hanamesh/core@0.6.1
```

## Check your device and link an account

1. Reopen the same DSH profile. Select **HanaMesh** in the sidebar, then **Account & device**.
2. To link this device, choose **Link on website**. Sign in or create an account on the website, confirm the link and return to DSH. Linking requires recording to be on and the device to be registered.
3. Open **Settings → HanaMesh** to check the server and website addresses, inspect component versions or check for updates. If a component is missing, check that it is installed and enabled in this profile.

With Usage installed, open **HanaMesh → Usage** to review events or turn off **Record usage**. Core alone does not provide that tab. For a registered device with sharing on, **Account & device** also offers a withdrawal action.

## Remove

If you want Usage to request deletion of this device’s raw server records, turn recording off and confirm while both plugins are still installed. Check the result before removing them. Uninstalling a package does not send that request.

If you installed Core separately, remove it with the command below. Usage depends on Core for signing and reporting.

```sh
dsh plugin --profile web remove @hanamesh/core
```

If you installed the suite with the first command, removing its package removes all four bundled components together.

```sh
dsh plugin --profile web remove @hanamesh/hanamesh
```

## Compatibility

Core 0.6.1 declares DSH peers from 0.2.0-rc.2 through 0.3.x, excluding 0.4 prereleases. The suite above starts at DSH 0.2.2-rc.1. Use Node.js 24.13.1 or later in the 24.x line. A fresh profile may report missing host peers during installation. Check the host versions if the panel does not appear.

## What leaves your device

- Registration sends a public key, a server challenge and a signature to `api.hanamesh.com` by default. The device label can include your hostname, operating system, CPU architecture and host application. The private key stays on your device.
- Linking opens `market.hanamesh.com` by default. The link includes the device ID, a one-time challenge, a signature and expiry information. Keep it private.
- Account, points and activity requests use your device ID and signed headers. Activity queries can include a date range. If you change saved items, followed authors or agent access, Core sends the relevant item, author or agent ID and the requested change. Update checks look up package information in the npm registry.
- The separate Usage component can upload signed activity while recording is on. Turning it off does not unregister the device.

## Links and license

[HanaMesh setup guide](https://market.hanamesh.com/en/connect) · [Core 0.6.1 npm manifest](https://registry.npmjs.org/@hanamesh%2Fcore/0.6.1) · [MIT license](LICENSE)
