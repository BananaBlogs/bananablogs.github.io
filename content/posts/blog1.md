+++
date = '2026-10-09T23:37:40-04:00'
draft = true
title = 'Server-Side Decorations and winewayland'
+++

## Part 0: Background

Windows and Wayland are quite different. For the purposes of server side decorations I will introduce some Windows terminology in the following diagram of this example window. For the purposes of an example it is a "normal" window with `WS_OVERLAPPEDWINDOW | WS_VISIBLE` style, this style includes `WS_CAPTION` which is how we know that the window has a titlebar.

![diagram0a](/images/non-client-example.svg)

If we assume that this window is `400x300` including its non-client area then the window rects in wine could look like the following:

With **client side decorations (CSD)**:  

window: `(0, 0)-(400,300)`  
client: `(3,23)-(397,297)`  
visible: `(0,0)-(400,300)`

As is evident from these example rects, the non-client area (which is part of the window rect) includes the titlebar and also the window border.  With **server-side decorations (SSD)**, the non-client area no longer exists in the driver POV (winewayland in this case).

Therefore, we have:

window: `(0, 0)-(400,300)`  
client: `(3,23)-(397,297)`  
visible: `(3,23)-(397,297)`

In general I will use the term "window" to refer to a window from the windows POV, and I will use the word "surface" to represent a `wl_surface` + associated baggage (the Wayland POV). Note that the final approach to how these features work in some future version of upstream wine may be different than how I have presented them in this blog post.

## Part 1: It's Impossible

This is what my thinking was originally, lets go through why I thought this was the case.

The `zxdg_toplevel_decoration_v1` protocol version 1 states (only version 1 existed at the time):

> For objects of version 1, creating an `xdg_toplevel_decoration` from an `xdg_toplevel` which has a buffer attached or committed is a client error, and any attempts by a client to attach or manipulate a buffer prior to the first `xdg_toplevel_decoration.configure` event must also be treated as errors.

This is in total disagreement with how Windows works. A window can add or remove a `WS_CAPTION` style flag whenever it wants and the associated window will not be destroyed and recreated like we would have to do with Wayland. 

You might be asking, why not use `zxdg_toplevel_decoration_v1::set_mode` to tell the compositor that we prefer a CSD? The issue is that this is not a matter of preference for winewayland, as the compositor **must** not decorate windows that we know cannot be decorated (e.g a previously unshaped window that gains a shape). The same applies for the opposite, the compositor could just ignore that we requested SSD mode. Let's take a look at why this is a problem for winewayland:

```mermaid
---
config:
  flowchart:
    wrappingWidth: 600
---
flowchart TD
    A --> |...|G[pGetWindowStyleMasks]
    G --> N[NtUserAdjustWindowRect]
    %%  N --> D[apply_window_pos]
    N --> |...|H[pWindowPosChanged]
    H --> I["Create xdg_toplevel"]
    I --> |...|P(["WM_WAYLAND_CONFIGURE"])
    P --> P1["NtUserSetRawWindowPos"]

    K --> |...|O["zxdg_toplevel_decoration_v1::configure"]
    O --> |...|U["xdg_surface::configure"]
    U --> Y["Post WM_WAYLAND_CONFIGURE"]

    I ~~~ O
    Y ~~~ P
    
    subgraph row [" "]
      A([Application Thread])
      K([Winewayland Dispatcher])
    end

```

win32u's `pGetWindowStyleMasks` call is what tells win32u if the visible rect should include the client side decorations or not. If the app changes its window style (which it is free to do) we are unable to accomodate it without recreating the toplevel since `zxdg_toplevel_decoration_v1::set_mode` doesn't work for us as described above.

This was the primary reason that I was deterred from looking further into the server-side decorations situation at the time.

## Part 2: A New Hope

One day I saw this amazing piece of news:

> For objects of version 2 or newer, creating an `xdg_toplevel_decoration` from an `xdg_toplevel` which has a buffer attached or committed is allowed. The initial decoration mode of the surface if a buffer is already attached depends on whether a `xdg_toplevel_decoration` object has been associated with the surface or not prior to this request.

> If an `xdg_toplevel_decoration` was associated with the surface, then destroyed without a surface commit, the previous decoration mode is retained.

Best. Day. Ever. (but not really)

Let's look at that diagram from before, but this time with some hypothetical implementation of `zxdg_toplevel_decoration_v1` version 2 for winewayland:

```mermaid
---
config:
  flowchart:
    wrappingWidth: 600
---
flowchart TD
    A --> |...|G[pGetWindowStyleMasks]
    G --> N[NtUserAdjustWindowRect]
    N --> |...|H[pWindowPosChanged]
    H --> I["Create/Destroy zxdg_toplevel_decoration_v1"]
    I --> |...|P(["WM_WAYLAND_CONFIGURE"])
    P --> P1["NtUserSetRawWindowPos"]

    K --> |...|O["zxdg_toplevel_decoration_v1::configure"]
    O --> |...|U["xdg_surface::configure"]
    U --> Y["Post WM_WAYLAND_CONFIGURE"]

    I ~~~ O
    Y ~~~ P
    
    subgraph row [" "]
      A([Application Thread])
      K([Winewayland Dispatcher])
    end

```
There's still no avoiding guessing which decoration mode the compositor will pick. For example, if we attempt to adjust the visible rect and apply the new decoration state after the initial window position is set (at `pWindowPosChanged`) this would lead to problems when tiled states (e.g in a tiling WM, or maximizing a window in a floating WM) since we have a strict size hint to follow in these states. 

**TODO: add another diagram**

If an app starts maximized we use the compositor provided size hint with our client decorated assumption (which was made in the call to `pGetWindowStyleMasks`). Then we realize the compositor did respect our server-side decorated preference, so we adjust the size of the window and now there is a gap between the edges of your screen and the window. If the compositor works correctly, we should recieve a new size hint and then resize the app for the second time. 

**TODO: third diagram to show the resizing**

I don't know about you but I certainly don't think Windows works that way, so who knows how many issues that will cause with Windows apps. And who knows how many Wayland compositors work properly...

TLDR: Assuming client decorated would be spec complaint but would cause issues in the most common case that the compositor does respect our server-side decorated preference.

Clearly if we guess wrong the consequences are bad, so why don't we try to guess the more likely option: we will be server side decorated. Like the above method, we can support this in a spec-complaint way. However, it could lead to the same issue as above but in reverse: the window would be too large and we would be shrinking it. This option is the one I went with, and it seems to work well with most compositors since they do respect our server-side decorations preference! (AKA: nobody has complained yet)

## Part 3: `xdg_popup` Says Hello

Yeah so you would think after all that trouble it would work, but it turns out we have some regressions. 

![clipping](/images/clipping.png)

That looks very much like a KWin bug... seems like it can't handle a subsurface going out of window geometry bounds. Let's ask Xaver Hugl just to be sure!

> "xdg_popup is the only option to avoid the clipping. Or, if you can, constrain the [subsurface] to be within the parent window geometry, to avoid the problem entirely." - Xaver Hugl

So `xdg_popup` it is... and this one is an even bigger can of worms than server side decorations ever was or could be.

But before we go and try to implement it, does it even make sense for those windows to be `xdg_popup`?

The popup window in the above screenshot are considered "unmanaged", which means they have a specific set of attributes (a combination of style flags plus some other conditions). For example, we know for sure an unmanaged window doesn't have a titlebar.
I believe the idea of unmanaged vs managed originates from winex11, and was also incorporated into winewayland much before I got my hands into it.

```c
    /* child windows are not managed */
    style = NtUserGetWindowLongW(hwnd, GWL_STYLE);
    if ((style & (WS_CHILD|WS_POPUP)) == WS_CHILD) return FALSE;
    /* activated windows are managed */
    if (!(swp_flags & (SWP_NOACTIVATE|SWP_HIDEWINDOW))) return TRUE;
    if (hwnd == get_active_window()) return TRUE;
    /* windows with caption are managed */
    if ((style & WS_CAPTION) == WS_CAPTION) return TRUE;
    /* windows with thick frame are managed */
    if (style & WS_THICKFRAME) return TRUE;
    if (style & WS_POPUP)
    {
        /* popup with sysmenu == caption are managed */
        if (style & WS_SYSMENU) return TRUE;
        /* full-screen popup windows are managed */
        if (fullscreen) return TRUE;
    }
    /* application windows are managed */
    ex_style = NtUserGetWindowLongW(hwnd, GWL_EXSTYLE);
    if (ex_style & WS_EX_APPWINDOW) return TRUE;
    /* windows that own popups are managed */
    if (has_owned_popups(hwnd)) return TRUE;
    /* default: not managed */
    return FALSE;
```

One observation is that windows with a caption (titlebar) are managed. In general, winewayland creates a toplevel for managed windows. An unmanaged window with a valid `window_surface` and owner would currently lead to a `wl_subsurface` being created. So our task would be to replace the `wl_subsurface` with the proposed `xdg_popup`. It turns out that `xdg_popup` is better than a `wl_subsurface` for unmanaged windows with an owner because they are their own seperate windows instead of being embedded in the owner window (e.g child window). For those familiar with X11, these types of windows map well to `CWOverrideRedirect` (and that's what `winex11.drv` uses for unmanaged windows!). IMO `xdg-popup` is much closer to `CWOverrideRedirect` than a subsurface with the added benefit of fixing our bug. It even allows for unifying the handling of `xdg_toplevel` and `xdg_popup` since they both use `xdg_surface`. Lets give this a try!

To create an `xdg_popup` we need a two ingredients.

1. A parent `xdg_surface`. Easy requirement to statisfy: Just use the owner window to grab it, if we don't have one fall back to using a toplevel.
2. A `xdg_positioner`, or one specified through some other protocol before the `xdg_popup` is comitted. This is where it gets more interesting.

A valid `xdg_positioner` also has a few requirements.

1. A non-zero anchor rectangle (with respect to the owner `xdg_surface` geometry)
2. a non-zero size (of the popup)

Getting the size of the popup is relatively straight forward, it is stored within the `window_rects` given in `pWindowPosChanged` driver callback[^1]. But what about that anchor rectangle... the owner surface can change size at any time and we would need to ensure that the anchor doesn't fall outside the owner surface. To work around this, we know that toplevel surface must have a size of at least `1x1` and a top-left corner of `(0,0)` so our anchor rectangle is `(0,0)-(1,1)` and is always valid. But now our popup won't spawn in the correct location, since it relies on the anchor for positioning. Enter `xdg_positioner::set_offset`, we pass in the appropriate values whilst using bottom right positioner gravity and it works! (Note: I'm not sure if the positioner gravity is necessary yet)

![working popup](/images/working_popup.png)

Then if the `xdg_popup` moves on the windows side, we can use `xdg_popup::reposition` to move it and make the wayland side match what is happening on the Windows side. Neat!

Except for one problem: `xdg_popup` can be dismissed at any time by the compositor (`xdg_popup::popup_done`), luckily the protocol only defines this to occur when a popup has a "grab" and we don't use those. However, it does not define behavior of ungrabbed popups, which means theoretically we would need to handle that case. Our unmanaged window doesn't have such restriction, so what can we do? Just create the popup again if we get a `xdg_popup::handle_done`, an absolutely terrible solution but one that we are forced to use. Alternatively, we could destroy the window on the windows side but would that behavior be undesireable (i.e trigger a bug in the application)? There is no way to know all the possible ways a compositor could behave.

And another problem: A compositor could theoretically ignore our choosen position and move that `xdg_popup` somewhere where we don't want it. Theoretically, this could lead to a feedback loop where the windows side keeps moving that `xdg_popup` back to where it should be and the Wayland compositor moves it somewhere else. The protocol seems to suggest that with no constraint adjustments the popup won't be moved by the compositor:

From `xdg_positioner::set_offset`:

> Specify the surface position offset relative to the position of the anchor on the anchor rectangle and the anchor on the surface. For example if the anchor of the anchor rectangle is at (x, y), the surface has the gravity bottom|right, and the offset is (ox, oy), the calculated surface position will be (x + ox, y + oy). The offset position of the surface is the one used for constraint testing. See set_constraint_adjustment.

For now, I have decided to not sync the wayland position with the windows one since I am not sure if we can assume that the popup won't be moved from where we want it. It would be nice if it was spelled out more clearly for us noobs to understand :)

## Part 4: Bugs, Conclusions, Profit

**TODO: Talk about the bug with ack_configure handling and the other bug with smithbox**

Wine has had an extremely annoying bug with `winex11.drv` where on some CEF applications the SSD's would cut off a window's CSD, leading to black portion of windows on `winex11.drv`[^2]. `winewayland.drv` ended up having problems too, where the client surface would overlap the host titlebar, which causes different issues. The logic in Wine for enabling SSDs had seemed pretty flawless, but the `winewayland.drv` implementation is what finally made me understand what the issue was since it gave a very clear visual on exactly what was happening. 

Here is how the ZZZ launcher looked under `winex11.drv` before this issue was fixed

![Broken ZZZ Launcher](/images/broken_hyp.png)

If it is not clear, the the top ~20 pixels of the application are cut off due to the SSD. Let's look at the `get_visible_rect` method that computes the visible rect dimensions to see why this is happening. 

```c
static RECT get_visible_rect( HWND hwnd, BOOL shaped, UINT style, UINT ex_style, const struct window_rects *rects )
{
    UINT dpi = get_dpi_for_window( hwnd ), style_mask, ex_style_mask;
    RECT visible_rect, rect = {0};

    if (get_present_rect( hwnd, &rect, get_thread_dpi() )) return rect;
    if (IsRectEmpty( &rects->window ) || EqualRect( &rects->window, &rects->client ) || shaped || !decorated_mode) return rects->window;
    if (!user_driver->pGetWindowStyleMasks( hwnd, style, ex_style, &style_mask, &ex_style_mask )) return rects->window;
    if (!NtUserAdjustWindowRect( &rect, style & style_mask, FALSE, ex_style & ex_style_mask, dpi )) return rects->window;
```

The way wine computes the visible rect size is rather clever. Depending on the window style an application has, the size of its rect may be different, and there's a builtin win32u routine that computes this for us (`NtUserAdjustWindowRect`). So we pass in a style using the driver provided style masks and get back a new rect that we use as the visible rect!

Like I described in the introduction, the dimensions of the visible rect is what a driver uses to set up the size of its windows. What if after window rect is adjusted the visible rect is smaller than the client rect? This would lead to the exact behavior I was seeing with winewayland. Therefore, let's try checking if the client rect extends beyond the visible rect.

```c
    /* fall back to the window rect if the client rect extends beyond the visible rect */
    if (visible_rect.top > rects->client.top || visible_rect.bottom < rects->client.bottom) return rects->window;
    if (visible_rect.left > rects->client.left || visible_rect.right < rects->client.right) return rects->window;
```

Now will it work? 

![working ZZZ launcher](/images/working_hyp.png)

Wallahi, it does!

Now that we are at the end of this blog post, you may be wondering when you can expect to use this work. You can already use it, and many users have been enjoying a server-side decorations implementation for a long time since it has been part of `Proton-EM` and its derivative projects (`GE-Proton`, `Proton-Cachyos` and `DW-Proton`) for several months now.

Thanks for reading :3

[^1]: Note that this size is likely only used for constraint adjustment as we specify our actual size with `xdg_surface::set_window_geometry`
[^2]: Or at least it used to, seems that something has changed and now `winex11.drv` seems to share the same behavior as `winewayland.drv` on KWin + XWayland at least.
