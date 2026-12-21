+++
date = '2026-12-20T23:37:40-04:00'
draft = true
title = 'Proton-EM: Building upon Proton, and Giving Back'
+++

This post covers how [Proton-EM](https://github.com/BananaWorks07/Proton) helped bring FSR 4 to Proton Experimental, and where projects like Proton-GE, Proton-CachyOS, and DW-Proton got some of their features from.

## Motivations

For a long time Proton-EM has existed locally, if I found a game that didn't work I would often write a patch for it on top of Proton Experimental and then get to playing that game. Honestly, I used to have more fun doing that than playing the games themselves. Each game I fixed was a new learning experience for me, and the more I did this the more I learned systems programming. I started with knowing almost nothing about systems, I just knew the basics of C, so wine development helped me learn so much over just 2-3 years. I remember just staring at the programs I disassembled using Ghidra for hours until it clicked. In fact, I often skipped studying and homework just to work on wine (and other projects) because at some point I found little value in school. Fast forward a few years and I had gotten into a university and I was just sitting idle during my last few months of high school just waiting for it to end. Around March or April 2025, my parents had bought me a new laptop (for university of course), and it had the almighty AMD HX 370, so naturally one of the first things I tried was compiling Proton and it finished the entire thing in like 2 hours ... god damn this would be a mighty (portable) development machine. 

## FSR 4

When FSR 4 was first made to work under Proton, people modified the `amdxcffx64.dll` driver DLL that it shipped within. This is not really a sustainable solution (the offsets to patch will change with every update), and it was evident that it relied on some parts of an AMD D3D12 driver DLL, `amdxc64.dll`, to be implemented in order for it to work. Luckily, I already had already reverse engineered other AMD DLLs back in 2023-2024 (see [The AMD Rabbit Hole](#the-amd-rabbit-hole)) so I was ready to jump on that challenge. I was even able to test the code since Hans-Kristian Arntzen had gotten the FP8 version running on RDNA3 through an emulation path. After I spent a few hours in Ghidra working through `amdxcffx64.dll`, I had something working, and I released my work as [Proton-FSR4](https://github.com/BananaWorks07/wine-builds/releases/tag/fsr4) where I would just upload new builds of Proton, replacing the old ones. 

![Working FSR4](/images/FSR4.png)

However, it required constant maintenance updates due to vkd3d-proton getting updates for FSR4. Eventually, I realized that uploading builds on GitHub without versioning was not a good experience for the user. So I repurposed my already existing fork of Proton, ported FSR 4 support, and added video codecs, umu support, and a barebones winewayland. That became Proton-EM.

On July 15th 2025, I created a [pull request](https://github.com/ValveSoftware/wine/pull/290) to add my implementation of `amdxc64` to Proton (with support for FSR 4.0.0 and Anti-Lag 2), and this was merged into Proton Experimental. Unfortunately, future FSR4 revisions required more work to function, and this is where upstream Proton's solution and mine differ. 

#### Proton's Solution

Since I didn't have anything to do with their code, I can only guess based on the end result what occurred. 

Presumably, Valve had an interest in making FSR 4.1.1 INT8 to work on the Steam Machine. So, Arek Hiler at CodeWeavers took the already existing `amdxc64` shim I had created, and [automatically enabled FSR 4 for RDNA 3 GPUs](https://github.com/ValveSoftware/wine/commit/77f9f14ad5996e22151f63acc9de492afde356b4). Then, someone (Presumably AMD) created a modified version of the FSR 4.1.1 `amdxcffx64.dll` that whitelists all RDNA 3 GPUs (through a table device IDs) to work with the FSR 4.1.1 INT8 path. Finally, either Valve or CodeWeavers included that DLL Proton. This meant we have FSR 4.1.1 INT8 working out of the box on RDNA 3 GPUs with Proton, with no MLFG or RDNA 4 support. However, that's plenty for the Steam Machine.

As far as I know, nothing more has been done on the topic of FSR 4 support in Proton Experimental to date (December 2026).

#### My Solution

Back when FSR 4.0.2 was released, its entire source code was mistakenly put on GitHub, including the headers for the `amdxc64` interfaces I needed to implement for it. At the time I had no idea that those headers weren't meant to be released (since an older version of them is already public), so I took them and modified them to be in the form of an `.idl` that is typically used to define `IUnknown` interfaces with Wine. After updating my prior work to use the new interfaces, I added a stub for the `IAmdExtD3DDevice8` interface required to make FSR 4.0.2 function with Proton. 

## winewayland

By far the greatest achievement of Proton-EM is its winewayland driver, and the story of how it came to be is kind of hilarious. My laptop has an HDR capable screen and so I thought let's try making Proton run natively on Wayland (surely winewayland is good enough for this). After a few hours I had something working, but it was nearly completely useless. The only HDR capable game I had at the time was Doom Eternal and mouse input on it was completely broken (not to mention it was blurry due to lacking fractional scaling). I tried it on my PC which also has an HDR capable monitor, but this also didn't work since the winewayland driver didn't support placing fullscreen windows on multiple monitors. At this point I was like, "Ok, so if we fix this and put it into a Proton build, everything will work properly?" I was dead wrong. I just kept finding one problem after another, and many of you found problems as well. Here is a short incomplete list of what I had to solve:

**Graphics:**
1. Fractional scaling was broken (Now implemented in upstream!)
2. OpenGL programs didn't work (due to a patch in Proton)
3. Fullscreen windows are not placed on the correct output
4. No EDID exposed to applications which causes crashes in many games
5. Cursed Vulkan Swapchain usage causes flickering in IdTech games[^1]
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
10. Non-functional steam input (Proton specific)

And there were a whole lot more issues than just this by the way... 

The only reason any of this was solved was because initially I thought "Surely, this is the last issue" and was proven wrong time and time again. At some point, I had effectively become the maintainer of the driver because I had already spent so much time debugging and rewriting code just to resolve these issues. This was made even worse by the fact that Alexandros Frantzis, the original creator of the winewayland driver, is no longer active. Just for context on how much was changed, I sometimes look at `git diff --stat` and every time it just gets more unhinged:

```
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
    {{< carousel-video src="/videos/deadkeys_wayland.webm" caption="Deadkeys working on winewayland for the first time (October 2025)" >}}
    {{< carousel-video src="/videos/persona5_minimize_wayland.webm" caption="Window Focus tracking on winewayland with Persona 5 Royal (March 2026)" >}}
    {{< carousel-video src="/videos/fullscreen_modeset.webm" caption="Improved emulated fullscreen support on winewayland (July 2026)" >}}
    {{< carousel-video src="/videos/dnspy_composition.webm" caption="OpenGL + GDI composition on winewayland (August 2026)" >}}
    {{< carousel-video src="/videos/ani_cursor_wayland.webm" caption="Animated cursors on winewayland (November 2026)" >}}
{{< /carousel >}}

With the improvements, is there any reason to use winewayland over winex11 as an end user? In my opinion not really (unless you don't want to use Gamescope for some reason), it still sucks for a lot of reasons related to the technical limitations of Wayland, but that's about as far as I will go in this blog post (perhaps a future one will go more into depth about this). There's little to no performance or latency benefit to using winewayland over winex11 on most setups either (given your GPU driver works correctly which some do not). The only benefit of winewayland I have seen in my daily use is if you need to juggle between multiple keyboard layouts then winewayland handles this much better, but work is being done upstream to improve winex11's handling of multiple keyboard layouts. 

However, with the direction the Linux desktop is headed someone needs to think about a world without X11 and I hope that my work, even if it doesn't make it upstream, shows that it is at least somewhat feasible to make a *good* Wayland backend for Wine. 

Note: This driver is the same one used by Proton-GE 10, DW-Proton and Proton-CachyOS. Proton-GE 11 took a bunch of code from proton-salkim (originally, Proton-CachyOS wineland, also based on Proton-EM) and added its own LLM written changes. 

## Anti Cheat Expert (and Others)

Essentially, I made the grave mistake of wanting to try a game called Strinova (on Linux because I don't use Windows). Obviously the kernel level Anti Cheat Expert (ACE) the game shipped with didn't work, so I opened up the proton logs to check what was happening. Typically, there would be an unimplemented function exception, and it would always be something extremely simple like `PsGetThreadProcess`, so I went ahead and implemented all of the needed ones over a few days and the game magically started working (online ranked matches and all). If I remember correctly, I released that initial version as Proton-EM 10.0-22, which was followed up by Proton-EM 10.0-23 (tagged on June 24, 2025. Probably also released around that time). Then, I woke up one day to find that GE had added those patches to Proton-GE 10-5 (June 29, 2025), people tried the patches on Delta Force, causing the game to work... then all hell broke loose.

{{<figure src="/images/bruh-meme.png" alt="Bruh Meme" width="150" >}}

For context, Delta Force is extremely anti "emulation", so they really did not want Wine to work with their game (completely beyond me why they chose this terrible anti cheat to achieve this). So, Proton-GE being able to boot and play Delta Force, allegedly caught the attention of the Delta Force developers and at that point it was just cooked (You better bet they were contacting Tencent). Pulling my releases did nothing since Proton-GE is just that much more popular. 

By the time I realized what happened, it was too late to activate damage control, since I think GE slept right after making the release. Thus, we were just stuck in this absolute mess wondering if I had accidentally forced Tencent to ban Linux from working even on the games where ACE worked on Linux through some workarounds (Like Wuthering Waves). Eventually, GE did wake up and pulled the release upon seeing the complete disaster that had occurred.

> "The 10-5 release was reverted due to the force push per the request of the wine-wayland patch set author, thus the version bumped to 10-6. It's one of those view weird instances where you will see a version missing in the releases. (This also happened in the past with media foundation stuff that Valve yelled at me about). Oopsie."
\- GloriousEggroll

W larp bro. 

Due to what happened, I split my Proton into a private and public version. The public version was the same Proton-EM as before this anti cheat fiasco, and I kept my ntoskrnl patches in the private version. Most development happened on the private version, and I would cherry pick patches onto the public branch. Alongside the regular development, I reworked all the ntoskrnl patches to be cleaner and more correct in the private version. Once I saw that it was safe to make that code public again, I brought the ACE patches back to the public branch and nothing catastrophic happened this time. Interestingly, some of the same functions that were implemented as part of getting ACE to work were also needed by other games that didn't use ACE like Neverness To Everness (NTE). 

Thanks to the efforts of Nello De Gregois, these patches were merged into upstream Wine and were promptly backported to Proton Experimental. Unfortunately, ACE got a bit of an upgrade as soon as this happened and now it needs a few unavoidable hacks to function. 

Note: This work is what DW-Proton was based on.

## The AMD Rabbit Hole

**AMD GPU Services (AGS)**

Back in late 2023, I had a silly idea to get the native (Windows) version of `amd_ags_x64.dll` working under Linux, and maybe even get HDR working on UE4 D3D11 titles that way. I found that this would require a somewhat accurate implementation of the internal extension interfaces for a few DLLs: `atiadlxx.dll` (ADL2), `amdxc64.dll` (D3D12 driver), `atidxx64.dll` (D3D11 Driver). The `atidxx64` implementation was the most difficult to make, since none of the interfaces are documented except for `IAmdDxExtInterface` and `IAmdDxExt` (taken from [here](https://github.com/GPUOpen-Tools/common_src_amddxext/blob/master/AmdDxExtApi.h)). This meant that most of the other interfaces had to be reverse engineered from the AGS DLL. To reach parity with the Proton AGS implementation, I reverse engineered the function tables of the depth bounds, UAV overlap, and multi draw indirect extensions. After some time in Ghidra working through `amd_ags_x64.dll` I got the following virtual function tables[^2]:

```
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

By 2024, I had something working in several games (without HDR) but the code wasn't good and it had a few issues. Then, for reasons I don't remember, I stopped working on reverse engineering it... maybe I found better things to do. 

By 2026, Paul Gofman had written a much improved version of `atiadlxx`, which solved a lot of the issues I had in my original version, so I decided to give it another try. After implementing a few functions within `atiadlxx`, fixing [a use after realloc bug](https://github.com/BananaWorks07/wine-valve/commit/78a809875fd1b744930b1047b02602669053b6b8) (I hope this gets fixed upstream at some point...), and finishing up the `atidxx64` implementation, I finally got a UE4 DX11 game working with HDR through statically linked AGS in July 2026.  

![GRIP working with HDR](/images/GRIP_HDR.png)

Other games, like Star Wars Jedi: Fallen Order, are also able to use AMD's D3D11 extensions with this implementation, but I haven't measured if there is a performance benefit yet.

## Where is Proton-EM 11?

Initially, I didn't really care much about the stability of Proton-EM releases, since it was always a project about learning and development. However, over time my standards for myself got higher and higher to the point where I don't want to release something unless it's perfect. Therefore, the timing between releases increased due to my workload in university, and also my personal standards for code are higher than ever before. However, since I let other projects like Proton-CachyOS/Proton-GE take my code (as they are allowed to GPL), I don't need to make a release for my improvements to make it into your hands. This has been what was happening for the last handful of months as I didn't have the time to maintain Proton (or even write Wine patches) because of how diabolical my university schedule was[^3]. 

So, Proton-EM 11 is still in the works, and as you can tell I want it to be something that meets the new bar I've set for myself.

More importantly, I made this blog post to show how far curiosity can take you. I started by patching games that didn't work, sometimes resulting in patches upstream, sometimes not. Eventually, that curiosity lead to huge endeavours like an improved winewayland driver. The bar for entry truly is just a willingness to put in the necessary effort. If anything, I hope this post inspires you to spend some time tinkering like I have.

PS: If you are taking ECE 391 next semester at UIUC, feel free to visit my office hours! I wasn't able to be a CA this semester (FA26) since I didn't have work authorization in the US. That is no longer the case. On that note, if you have some work that you think is a good fit for me, feel free to contact me!

[^1]: More details here: [MR !11342](https://gitlab.winehq.org/wine/wine/-/merge_requests/11342)
[^2]: Virtual function tables (vtables) are essentially an array of function pointers
[^3]: For the curious, I tasked myself with the fabulous combination of ECE 210, ECE 385, ECE 408, and ECE 498OS
