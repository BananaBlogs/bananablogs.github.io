+++
date = '2026-12-26T12:37:40-04:00'
title = 'Proton-EM: Building upon Proton, and Giving Back'
description = 'How Proton-EM helped bring FSR 4 to Proton Experimental, improved winewayland, and enabled anti-cheat compatibility in Proton-GE, Proton-CachyOS, and DW-Proton.'
+++

This post covers how [Proton-EM](https://github.com/BananaWorks07/Proton) helped bring FSR 4 to Proton Experimental, improvements to winewayland, and improved support for some games utilizing kernel level anti cheats. This code has been part of [Proton-GE](https://github.com/gloriouseggroll/proton-ge-custom), [Proton-CachyOS](https://github.com/CachyOS/proton-cachyos), and [DW-Proton](https://dawn.wine/dawn-winery/dwproton/) for over a year. 

## Motivations

For a long time Proton-EM has (kind of) existed locally, if I found a game that didn't work I would often write a patch for it on top of Proton Experimental and then get to playing that game. Honestly, I used to have more fun doing that than playing the games themselves. Each game I fixed was a new learning experience for me, and the more I did this the more I learned systems programming. I started with knowing almost nothing about systems, I just knew the basics of C, so Wine development helped me learn so much over just 2-3 years. I remember just staring for hours at the programs I disassembled using Ghidra until it clicked. In fact, I often skipped studying and homework just to work on Wine (and other projects) because I found school less important. 

Fast forward a few years and I had gotten into a university and I was just sitting idle during my last few months of high school just waiting for it to end. Around March or April 2025, my parents had bought me a new laptop (for university of course), and it had the almighty AMD HX 370, so naturally one of the first things I tried was compiling Proton and it finished the entire thing in like 2 hours ... god damn this would be a mighty (portable) development machine. 

## FSR 4

First, a little bit of background: Before FSR 4 released, AMD had wisely prepared for its release by writing code in the FSR 3.1 SDK that calls into their D3D12 driver `amdxc64.dll` to check for any newer upscaling "providers" (implementations of FSR). When FSR 4 released, the DLL that contained the driver side implementation was called `amdxcffx64.dll`. This meant that `amdxc64.dll` must load and call some function in `amdxcffx64.dll` to override the FSR provider in the SDK to FSR 4 provider from the driver. 

When the initial development of FSR 4 was occuring on Linux, people used the native windows `amdxc64.dll` and patched the `amdxcffx64.dll` to make it work. This is not really a sustainable solution because the patch will change with updates to the driver. The other option was to use Optiscaler, which also isn't ideal since it requires work per game to set up (and doesn't work with games that have strong anti-cheats). 

Luckily, I had already reverse engineered other AMD DLLs back in 2023-2024 (I'll get to that later) so I was ready to jump on the challenge of implementing the necessary parts of `amdxc64.dll`. I was even able to test the code on my new laptop since Hans-Kristian Arntzen had gotten the FP8 version running on RDNA 3 through an emulation path. After I spent a few hours in Ghidra working through `amdxcffx64.dll`, I finally got something working.

![Working FSR4](/images/FSR4.png)

I released my work as [Proton-FSR4](https://github.com/BananaWorks07/wine-builds/releases/tag/fsr4) where I would just upload new builds of Proton, replacing the old ones.  However, it required constant maintenance updates due to vkd3d-proton getting updates for FSR 4. Eventually, I realized that uploading builds on GitHub without versioning was not a good experience for the user. So I repurposed my already existing fork of Proton, ported FSR 4 support, and added video codecs, umu support, and a barebones winewayland. That became Proton-EM.

On July 15th 2025, I created a [pull request](https://github.com/ValveSoftware/wine/pull/290) to add my implementation of `amdxc64` to Proton (with support for FSR 4.0.0 and Anti-Lag 2), and this was merged into Proton Experimental. Unfortunately, future FSR 4 revisions required more work to function, and this is where upstream Proton's solution and mine differ. 

### Proton's Solution

Since I didn't have anything to do with their code, I can only guess based on the end result what occurred. 

Presumably, Valve had an interest in making FSR 4.1.1 INT8 to work on the Steam Machine. So, Arek Hiler at CodeWeavers took the already existing `amdxc64` shim I had created, and [automatically enabled FSR 4 for RDNA 3 GPUs](https://github.com/ValveSoftware/wine/commit/77f9f14ad5996e22151f63acc9de492afde356b4). Then, someone (presumably AMD) created a modified version of the FSR 4.1.1 `amdxcffx64.dll` that whitelists all RDNA 3 GPUs (through a table of device IDs) to work with the FSR 4.1.1 INT8 path. Finally, either Valve or CodeWeavers included that DLL in Proton. This meant we have FSR 4.1.1 INT8 working out of the box on RDNA 3 GPUs with Proton, with no Machine Learning Frame Generation (MLFG) or RDNA 4 support. However, this is plenty for the Steam Machine.

As far as I know, nothing more has been done on the topic of FSR 4 support in Proton Experimental to date (December 2026).

### My Solution

Back when FSR 4.0.2 was released, its entire source code was mistakenly put on GitHub, including the headers for the `amdxc64` interfaces I needed to implement for it. At the time I had no idea that those headers weren't meant to be released (since an older version of them is already public), so I took them and modified them to be in the form of an `.idl` that is typically used to define `IUnknown` interfaces with Wine. After updating my prior work to use the new interfaces, I added a stub for the `IAmdExtD3DDevice8` interface required to make FSR 4.0.2 function with Proton. 

`IAmdExtD3DDevice8::GetWaveMatrixProperties` allows the calling application (in our case the FSR 4 provider) to check if a certain type of WMMA is supported. For FSR 4 FP8, it checks if A (FP8), B (FP8), C (FP32), result (FP32) is supported on the current GPU[^1]. In Wine, I implement this check using the vkd3d-proton interface `ID3D12DeviceExt3` which allows us to query if FP8 WMMA is supported by the hardware using the `D3D12_AGS_EXTENSION_WMMA_FP8_NATIVE` enum.

Unfortunately, the MLFG driver side upgrade required a bit more work because AMD implemented MLFG upgrades using `UpdateFfxApiProviderEx` (in `amdxcffx64.dll`) which had a new parameter that pointed to some unknown data. Since `amdxcffx64.dll` is an internal DLL it has no headers or documentation, I had to figure out what this parameter was:

```c
struct unk_data {
    /* if unk[2] = 1 then MLFG is enabled
     * unk[0] = 1 required for FSR 4 to work at all */
    int unk[4];
    struct unk_data *next;
};
```

You might be wondering, what the other values of `unk[]` could mean? I have no idea, they aren't used as of whenever I reverse engineered that struct. I also have no idea why there is a next pointer. Anyways, with the new code set up to call `UpdateFfxApiProviderEx` MLFG basically just worked after some updates to `vkd3d-proton`. Amazing!

The next major change to my FSR 4 implementation happened when FSR 4.1.1 released, or more like a month before it released. For the first time I had a bit of a head start, since I got my hands on the FSR 4.1.1 provider a month early. With FSR 4.1.1, AMD created an INT8 quantization of their upscaling model for use with RDNA 3 discrete GPUs. However, there is nothing really RDNA 3 (discrete GPU) specific about it, and it could work on any GPU[^2]. Therefore, AMD added some code into `amdxcffx64.dll` to ensure that nobody could run it on integrated RDNA 3 GPUs or any other brand/generation GPUs in general. 

The check that we care about was implemented using `D3DKMTQueryAdapterInfo` with type `KMTQAITYPE_UMDRIVERPRIVATE`. The AMD graphics driver exposes two different chunks of private data, one that is `0x260` bytes large and another that is `0x4360` bytes. The caller selects which one using the `PrivateDriverDataSize` parameter of `D3DKMT_QUERYADAPTERINFO`. Originally, I went with implementing the `0x260` bytes version but due to what seems like a bug in native `amd_ags_x64.dll` (reading uninitialized memory), I ended up implementing the size `0x4360` private data. The contents of this data are entirely unknown, so I made some educated guesses based on the code within the `amdxcffx64.dll`.

```c
typedef struct
{
    /* 0x960 size */
    UINT32 reserved1[2]; /* 0 */
    UINT32 numInfo; /* 8 */
    USHORT vendorID; /* c */
    BYTE reserved2[6]; /* 0xE */
    USHORT deviceID; /* x14 */
    BYTE reserved3[0x94a];
    /* 0x3a00 size */
    struct
    {
        BYTE reserved1[0x894]; /* 0x0 */
        UINT32 pciInfo; /* U32 @ 0x894: bus number + function number + deviceNumber */
        BYTE reserved2[0x16c]; /* 0x898 */
        UINT32 adapterFamily;  /* U32 @ 0xa04: adapter family */
        UINT32 adapterRevision; /* U32 @ 0xa08: which GPU/APU it is in that family */
        BYTE reserved3[0x238]; /* 0xa0c */
        UINT32 unkFeature; /* U32 @ 0xc44: LSB needs to be set to 1 for RDNA */
        UINT32 unkROP1; /* U32 @ 0xc48: numROPs = unkROP1 * unkROP2 * 4 */
        UINT32 unkROP2; /* U32 @ 0xc4c */
        BYTE reserved4[0x2DB0]; /* If reporting GCN architecture, there is some fields in this reserved block */
    } info[1];
} AMDLargeDriverPrivate;
```

This is still not a correct structure, nor is it finished by any means. For example, I believe that some data within this structure is arranged as arrays of 4 elements for whatever reason (e.g `vendorID`/`deviceID`). Regardless, what is important for us is the `adapterFamily` field. The FSR 4.1.1 `amdxcffx64.dll` checks for the RDNA 4 family (`0x98`) for FSR 4 FP8, for RDNA 3/FSR 4 INT8 it checks for family `0x91`, and all other GPU families are just outright rejected. Now, we just need a way of detecting RDNA 4 and RDNA 3 support from the Wine side, so that we can supply the correct `adapterFamily`. 

RDNA 4 can be detected on RADV through checking if `VK_EXT_shader_float8` is supported. Now the neat part, remember what I said before about the INT8 quantized model working on any GPU? There actually shouldn't be [much of a difference](https://gpuopen.com/learn/wmma_on_rdna3/) in INT8 throughput on RDNA 3 vs RDNA 2. Therefore, we can just pretend to be RDNA 3 even when on RDNA 2, and run FSR 4.1.1 out of the box on RDNA 2. This is exactly what I opted to do by simply checking if the GPU supports `VK_KHR_fragment_shading_rate` (VRS).

With this, I got FSR 4 working on RDNA 2 within GTA 5 on June 15th 2026:

![FSR 4.1.1 on RDNA 2](/images/FSR4i8_GTA5.jpg)

The performance was decent, but it was still a bit too costly for my taste. However, I was pretty happy with the visual quality. I hadn't known what I was missing out on with respect to upscalers until I saw FSR 4 with my own eyes.  

This code has been in Proton-CachyOS and Proton-GE for quite some time too. Hopefully you enjoyed FSR 4 on RDNA 2 with Linux before it became officially supported on Windows :)

## winewayland

By far the greatest achievement of Proton-EM is its winewayland driver, and the story of how it came to be is kind of hilarious. My laptop has an HDR capable screen and so I thought let's try making Proton run natively on Wayland (surely winewayland is good enough for this). After a few hours I had something working, but it was nearly completely useless. The only HDR capable game I had at the time was Doom Eternal and mouse input on it was completely broken (not to mention it was blurry due to lacking fractional scaling). 

Then, I tried it on my PC which also has an HDR capable monitor, but this also didn't work since the winewayland driver didn't support placing fullscreen windows on multiple monitors. At this point I was like, "Ok, so if we fix this and put it into a Proton build, everything will work properly?" I was dead wrong. I just kept finding one problem after another, and many of you found problems as well. Here is a short, incomplete list of what I had to solve:

**Graphics:**
1. Fractional scaling was broken (Now implemented in upstream!)
2. OpenGL programs didn't work (due to a patch in Proton)
3. Fullscreen windows are not placed on the correct output
4. No EDID exposed to applications which causes crashes in many games
5. Cursed Vulkan Swapchain usage causes flickering in IdTech games[^3]
6. Direct scanout doesn't work in some compositors (performance sucks)
7. Missing server-side decorations (Massive can of worms)

**Input:**
1. Right Shift key was read as Left Shift (Fixed in upstream!)
2. `SetCursorPos` doesn't work correctly when the mouse is in motion
3. Rawinput wasn't implemented (Rawinput support is now in upstream winewayland!)
4. Numlock doesn't work
5. Updating pointer constraint rect doesn't have a `wl_surface::commit`
6. Dead keys did not work
7. Scrolling up/down on a touchpad didn't work
8. Can't interact with portions of windows after resizing them
9. Keyboard layouts don't sync between threads of a process
10. IME can cause issues with key repeat
11. Non-functional Steam Input (Proton specific)

And there were a whole lot more issues than just this by the way... 

The only reason any of this was solved was because initially I thought "Surely, this is the last issue" and was proven wrong time and time again. At some point, I had effectively become the maintainer of the driver because I had already spent so much time debugging and rewriting code just to resolve these issues. This was made even worse by the fact that Alexandros Frantzis, the original creator of the winewayland driver, hasn't been active upstream as of writing. Just for context on how much was changed, I sometimes look at `git diff --stat` and every time it just gets more unhinged:

```txt
 $ git diff --stat 7a5ee78b5ba0593c3990a81b67407d6f7b6125af..HEAD -- dlls/winewayland.drv/*.c

 dlls/winewayland.drv/display.c             |  277 +++++++++++------
 dlls/winewayland.drv/dllmain.c             |    6 +
 dlls/winewayland.drv/opengl.c              |   44 ++-
 dlls/winewayland.drv/vulkan.c              |   90 +++++-
 dlls/winewayland.drv/wayland.c             |  242 +++++++++++++--
 dlls/winewayland.drv/wayland_data_device.c |  165 ++++++-----
 dlls/winewayland.drv/wayland_keyboard.c    |  346 ++++++++++++++++++----
 dlls/winewayland.drv/wayland_output.c      |  433 +++++++++++++++++++++++++--
 dlls/winewayland.drv/wayland_pointer.c     |  833 +++++++++++++++++++++++++++++++++++++++-------------
 dlls/winewayland.drv/wayland_surface.c     | 1372 +++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++----------------
 dlls/winewayland.drv/wayland_text_input.c  |  115 ++++++--
 dlls/winewayland.drv/wayland_touch.c       |  245 ++++++++++++++++
 dlls/winewayland.drv/waylanddrv_main.c     |   47 ++-
 dlls/winewayland.drv/window.c              |  506 +++++++++++++++++++++----------
 dlls/winewayland.drv/window_surface.c      |   10 +
 15 files changed, 3800 insertions(+), 931 deletions(-)
```

Even trying to figure out where to begin when it comes to upstreaming this code is a challenge since such a large amount of the original code is either missing features, had a bug, or was replaced due to other (often necessary) refactoring.

Here are a few images/videos of games and apps running on various revisions of the Wayland driver from 2025-2026:

{{< carousel label="Games on winewayland">}}
    {{< carousel-image src="/images/BTD6_wayland.png" alt="BTD6 on winewayland (May 2025)" caption="BTD6 was the first game I ran on Proton-EM's winewayland (May 2025)" >}}
    {{< carousel-image src="/images/halo_wayland.png" alt="Halo Infinite on winewayland (May 2025)" >}}
    {{< carousel-image src="/images/eternal_wayland.png" alt="Doom Eternal with HDR on winewayland (July 2025)" >}}
    {{< carousel-video src="/videos/deadkeys_wayland.webm" caption="Dead keys working on winewayland for the first time (October 2025)" >}}
    {{< carousel-video src="/videos/persona5_minimize_wayland.webm" caption="Window Focus tracking on winewayland with Persona 5 Royal (March 2026)" >}}
    {{< carousel-video src="/videos/fullscreen_modeset.webm" caption="Improved emulated fullscreen support on winewayland (July 2026)" >}}
    {{< carousel-video src="/videos/dnspy_composition.webm" caption="OpenGL + GDI composition on winewayland (August 2026)" >}}
    {{< carousel-video src="/videos/ani_cursor_wayland.webm" caption="Animated cursors on winewayland (November 2026)" >}}
{{< /carousel >}}

With the improvements, I still don't think winewayland can ever really replace winex11. There are still a lot of issues that likely can never get resolved without some sort of absolute window positioning protocol for example. However, with the direction the Linux desktop is headed someone needs to think about a world without X11.

I hope that my work, even if it doesn't make it upstream, shows that it is at least somewhat feasible to make a *good* Wayland backend for Wine. 

### Automatic HDR

After implementing some more neccessary bits for HDR (e.g emulation of CTA-861 HDR static metadata within EDID) within winewayland, I could detect support for HDR and expose it through `DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO` (support for this in Wine was introduced with [this MR for winemac](https://gitlab.winehq.org/wine/wine/-/merge_requests/9556)). Using a small [patch to DXVK](https://github.com/BananaWorks07/dxvk/commit/cb378cfa16ed9ee573fb2b923a7dcb020cd54440), I tried it with a game in January 2026 before leaving for university, and it worked perfectly on AMD. 

However, the Nvidia driver was quite far behind at the time and didn't expose support for the `VK_COLOR_SPACE_HDR10_ST2084_EXT` and `VK_COLOR_SPACE_EXTENDED_SRGB_LINEAR_EXT` that games use for HDR under Wayland. So I had to wait before I could release this. Two months later, in March 2026, the Nvidia 595 driver released with support for those under Wayland. I released [Proton-EM 10.0-35-HDRTEST](https://github.com/BananaWorks07/Proton/releases#release-EM-10.0-35-HDRTEST) in response. 

The Nvidia 595 driver had another issue that caused games to crash due to missing HDR metadata santitization from `vkSetHDRMetadataEXT`, and this was finally fixed with the Nvidia 610 driver. Far too late since compositors had started to support [windows_bt2100](https://wayland.app/protocols/color-management-v1#wp_color_manager_v1:request:create_windows_bt2100).

Although I was initially worried about regressisons, there are actually several advantages to enabling HDR by default. For example, compositors that don't support `windows_scrgb`/`windows_bt2100` (like GNOME) will not have HDR enabled automatically. This way if someone can't get HDR to show up within a game, we know that it's something wrong with their setup rather than the colors being mysteriously wrong.

This version of the Wayland driver is the same one used by Proton-GE 10, DW-Proton and Proton-CachyOS. Proton-GE 11 took a bunch of code from proton-salkim (originally, Proton-CachyOS wineland, also based on Proton-EM) and added its own LLM-assisted changes. Currently, I am working on improving the code to make it more ready for upstream Wine.

## Anti Cheat Expert

Essentially, I made the grave mistake of wanting to try a game called Strinova (on Linux because I don't use Windows). Obviously the kernel level Anti Cheat Expert (ACE) the game shipped with didn't work, so I opened up the proton logs to check what was happening. Typically, there would be an unimplemented function exception, and it would always be something extremely simple like `PsGetThreadProcess`, so I went ahead and implemented all of the needed ones over a few days and the game magically started working (online ranked matches and all).

I released that initial version as Proton-EM 10.0-22, which was followed up by Proton-EM 10.0-23 (tagged on June 24, 2025. Probably also released around that time). Then, I woke up one day to find that GE had added those patches to Proton-GE 10-5 (June 29, 2025), people tried the patches on Delta Force, causing the game to work... then all hell broke loose.

{{<figure src="/images/bruh-meme.png" alt="Bruh Meme" width="150" >}}

For context, Delta Force is extremely anti "emulation", so they really did not want Wine to work with their game (completely beyond me why they chose this terrible anti cheat to achieve this). So, Proton-GE being able to boot and play Delta Force, allegedly caught the attention of the Delta Force developers and at that point it was just cooked (you better bet they were contacting Tencent). Pulling my releases did nothing since Proton-GE is just that much more popular. 

By the time I heard about what happened, it was too late to do damage control, since I think GE slept right after making the release. Thus, we were just stuck in this absolute mess wondering if I had accidentally forced Tencent to ban Linux from working even on the games where ACE worked on Linux through some workarounds (like Wuthering Waves). Eventually, GE did wake up and pulled the release upon seeing the complete disaster that had occurred.

> "The 10-5 release was reverted due to the force push per the request of the wine-wayland patch set author, thus the version bumped to 10-6. It's one of those view weird instances where you will see a version missing in the releases. (This also happened in the past with media foundation stuff that Valve yelled at me about). Oopsie." 
> 
> \- GloriousEggroll

Due to what happened, I split my Proton into a private and public version. The public version was the same Proton-EM as before this anti cheat fiasco, and I kept my ntoskrnl patches in the private version. Most development happened on the private version, and I would cherry pick patches onto the public branch. Alongside the regular development, I reworked all the ntoskrnl patches to be cleaner and more correct in the private version. 

Once I saw that it was safe to make the ntoskrnl code public again, I brought the ACE patches back to the public branch and nothing catastrophic happened this time. Interestingly, some of the same functions that were implemented as part of getting ACE to work were also needed by other games that didn't use ACE like Neverness To Everness (NTE). 

Thanks to the efforts of Nello De Gregois, these patches were merged into upstream Wine and were promptly backported to Proton Experimental. Unfortunately, ACE got a bit of an upgrade as soon as this happened and now it needs a few unavoidable hacks to function. In addition, DW-Proton borrowed many of Proton-EM's ntoskrnl patches, and built upon them in several ways to make games like NTE function under Linux. 


## The AMD Rabbit Hole

Back in late 2023, I had a silly idea to get the native (Windows) version of `amd_ags_x64.dll`, the AMD GPU Services (AGS) library, working under Linux, and maybe even get HDR working on UE4 D3D11 titles that way. This enables games that linked the AGS library statically to utilize the AGS library under Proton. I found that doing this would require a somewhat accurate implementation of the internal extension interfaces for a few DLLs: `atiadlxx.dll` (ADL2), `amdxc64.dll` (D3D12 driver), `atidxx64.dll` (D3D11 Driver). 

The `atidxx64` implementation was the most difficult to make, since none of the interfaces are documented except for `IAmdDxExtInterface` and `IAmdDxExt` (taken from [here](https://github.com/GPUOpen-Tools/common_src_amddxext/blob/master/AmdDxExtApi.h)). This meant that most of the other interfaces had to be reverse engineered from the AGS DLL. 

To reach parity with the Proton AGS implementation, I reverse engineered the function tables of the depth bounds, UAV overlap, and multi draw indirect extensions. After some time in Ghidra working through `amd_ags_x64.dll` I got the following virtual function tables[^4]:

```txt
field_0x160 (0xf):
    0x0 = AddRef
    0x8 = Release
    0x10 = virtual destructor
    0x18 = BeginUAVOverlap
    0x20 = EndUAVOverlap
    0x28 = GetVersion (called on init, prob some kind of version getter)
    0x30 = BeginUAVOverlapCtx
    0x38 = EndUAVOverlapCtx

field_0x168 (0xb):
    0x0 = AddRef
    0x8 = Release
    0x10 = virtual destructor
    0x18 = SetDepthBounds
    0x20 = GetVersion
    0x28 = SetDepthBoundsCtx

field_0x170 (0x11):
    0x0 = AddRef
    0x8 = Release
    0x10 = virtual destructor
    0x18 = GetVersion
    0x20 = MultiDrawIndirect
    0x28 = MultiDrawIndexedIndirect
    0x30 = MultiDrawIndirectCount
    0x38 = MultiDrawIndexedIndirectCount
    0x40 = MultiDrawIndirectCtx
    0x48 = MultiDrawIndexedIndirectCtx
    0x50 = MultiDrawIndirectCountCtx
    0x58 = MultiDrawIndexedIndirectCountCtx
```

Note: The version from 2024 was missing a few methods, which were added in my reworked version in 2026, shown above.

Each interface is identified using an integer. For example, the UAV Overlap interface, `field_0x160`, has the id `0xf`. Then, an application gets a reference to an extension interface using `AmdDxExt::GetExtInterface` and passing in the appropriate ID. 

By 2024, Some games, like `Star Wars Jedi: Fallen Order`, were able to use AMD's D3D11 extensions through AGS with my implementation. However, a lot of the code was in rough shape due to missing information and it was getting harder and harder to make progress so I worked on other things for the time being.

In 2026, Paul Gofman had created a much better implementation of `atiadlxx` for Proton, so I decided to try again with his `atiadlxx` as my starting point.

After implementing a few missing functions in `atiadlxx`, fixing [a use after realloc bug](https://github.com/BananaWorks07/wine-valve/commit/78a809875fd1b744930b1047b02602669053b6b8) (I hope this gets fixed upstream at some point...), and finishing up my `atidxx64` implementation, I finally got `GRIP` (a UE4 DX11 game) working with HDR enabled through statically linked AGS in July 2026.  

![GRIP working with HDR](/images/GRIP_HDR.png)

The colorspace was set through AGS, where AGS updates the colorspace per output using the undocumented `ADL2_Display_SourceContentAttribute_Set` (`atiadlxx.dll`). I determined the function signature was
```c
int CDECL ADL2_Display_SourceContentAttribute_Set(ADL_CONTEXT_HANDLE ptr, int adapter_index, int display_index,
                                                  ADLSourceContentAttributes *attributes)
```
Initially, determing what data was stored in the `ADLSourceContentAttributes` structure seemed a bit tricky. However, the AGS metadata structure was documented, so it was rather easy to fill in the ADL2 one. 

```c
/* undocumented structure */
typedef struct
{
    UINT32 unk; /* 0x0: AGS sets this to 2 */
    UINT32 tf; /* 0x4: transfer function ADL_TF_* */
    UINT32 colorspace; /* 0x8: ADL_CS_* */
    UINT32 reserved; /* 0xc: (padding) */
    double chromaticityGreenX; /* 0x10 -> local_a8[4-5] (local_a8 is uint*) */
    double chromaticityGreenY; /* 0x18 -> local_a8[6-7] */
    double chromaticityBlueX; /* 0x20 -> local_a8[8-9] */
    double chromaticityBlueY; /* 0x28 -> local_a8[10-0xb] */
    double chromaticityRedX; /* 0x30 -> local_a8[0xc-0xd] */
    double chromaticityRedY; /* 0x38 -> local_a8[0xe-0xf] */
    double chromaticityWhiteX; /* 0x40 -> local_a8[0x10-0x11] */
    double chromaticityWhiteY; /* 0x48 -> local_a8[0x12-0x13] */
    double minLuminance; /* 0x50 -> local_a8[0x14-0x15] */
    double maxLuminance; /* 0x58 -> local_a8[0x16-0x17] */
    double maxContentLightLevel; /* 0x60 -> local_a8[0x18-0x19] */
    double maxFrameAverageLightLevel; /* 0x68 -> local_a8[0x1a-0x1b] */
    UINT32 disableLocalDimming; /* 0x70 -> local_a8[0x1c] */
} ADLSourceContentAttributes;
```

I am not sure what the `unk` parameter means, perhaps its a type to a union of some sort? AGS always sets `unk` to `2`, so I check for that within my `ADL2_Display_SourceContentAttribute_Set` implementation. 

Unfortunately, DXVK does not support setting the HDR state per output through `IDXGIVkInteropFactory1::SetGlobalHDRState`, nor does it support all the possible combinations of `tf` and `colorspace`. This meant the function cannot be implemented accurately on top of DXVK.

However, the colorsace and transfer function combinations that AGS supported were limited to essentially only the ones the DXVK interface supported. So, I made any other combinations print a `FIXME` in case they are used by some program I haven't seen before.

## Where is Proton-EM 11?

Initially, I didn't really care much about the stability of Proton-EM releases, since it was always a project about learning and development. However, over time my standards for myself got higher and higher to the point where I don't want to release something unless it's perfect. Therefore, the time between releases grew due to my workload in university, and my personal standards for code are higher than ever before. 

Since I let other projects like Proton-CachyOS/Proton-GE take my code (as the GPL allows), I don't need to make a release for my improvements to make it into your hands. This has been what was happening for the last handful of months as I didn't have the time to maintain Proton (or even write Wine patches) because of how diabolical my university schedule was[^5]. 

So, Proton-EM 11 is still in the works, and as you can tell I want it to be something that meets the new bar I've set for myself.

More importantly, I made this blog post to show how far curiosity can take you. I started by patching games that didn't work, sometimes resulting in patches upstream, sometimes not. Eventually, that curiosity led to huge endeavours like an improved winewayland driver. The bar for entry truly is just a willingness to put in the necessary effort. If anything, I hope this post inspires you to spend some time tinkering like I have.

PS: If you are taking ECE 391 next semester at [UIUC](https://illinois.edu/), feel free to visit my office hours! I wasn't able to join course staff this semester (FA26) since I didn't have work authorization in the US. That is no longer the case. On that note, if you have some work that you think is a good fit for me, feel free to [contact me](mailto:code@bananaworks.dev)! Please note that responses will come from a different email address for the time being.

[^1]: A WMMA operation is typically \(A \cdot B + C = D\), with D being the result
[^2]: Likely with bad performance on some older/lower spec GPUs
[^3]: More details here: [MR !11342](https://gitlab.winehq.org/wine/wine/-/merge_requests/11342)
[^4]: Virtual function tables (vtables) are essentially an array of function pointers
[^5]: For the curious, I tasked myself with the fabulous combination of ECE 210, ECE 385, ECE 408, and ECE 498OS
