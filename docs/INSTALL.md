# Install

Minutelark runs on Windows 10 22H2 and Windows 11, 64-bit.

Download only from the [releases page](https://github.com/fabwaseem/minutelark/releases). The files are not signed, because certificates cost money every year. That is why your system warns you. Check the file first, then decide.

## Check the download

Each release has a file `SHA256SUMS.txt`. Work out the checksum of your file and compare it with the line for the same name.

In PowerShell:

```powershell
Get-FileHash .\Minutelark_0.1.0_x64-setup.exe
```

If they differ, delete the file and download it again.

## Install

1. Open the setup file.
2. If "Windows protected your PC" appears, press **More info**, then **Run anyway**.
3. Follow the steps. It installs for your account only and needs no administrator.

Setup downloads the WebView2 runtime from Microsoft if your PC does not have it.

## Update

Minutelark does not update itself. Install the new version over the old one. Your meetings stay, and the library is copied before its format changes.

## Remove

Uninstall it like any other program. Your recordings stay on the disk so that they are not lost by accident. To delete them too, remove the data folder named in [PRIVACY.md](PRIVACY.md).
