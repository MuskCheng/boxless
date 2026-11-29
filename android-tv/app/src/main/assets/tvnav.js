/*
 * 电视端界面与遥控器交互层（仅在 APK 内注入，网页本身，以及电脑/手机浏览器都不受影响）。
 *
 * 交互模型（全屏观看，界面按需呼出）：
 *   确认 / 右键  —— 呼出左侧频道列表
 *   上下键       —— 播放界面直接切台（列表打开时改为在列表里选台）
 *   右键（列表内）—— 收藏 / 取消收藏当前频道
 *   确认         —— 播放选中频道并收起列表
 *   左键 / 返回  —— 收起列表；列表没开时返回交给 App，连按两次才退出
 *   MENU         —— 打开完整节目单
 *
 * 同一份文件里并存两套操作逻辑，按 input 能力自动选择（互不干扰）：
 *   遥控器 / 键鼠（html.tv-remote）：上面那套按键逻辑，底部只留节目信息 + 节目单；
 *   触屏（html.tv-touch）：点画面呼出列表、画面横向右滑拉出、列表项点一下切台、
 *                        底部条给回 <上一台 / 下一台>，一段时间不碰自动收起。
 *   两套共用同一个 tvNav 动作表，键盘按键在任何模式下都有效。
 *
 * 界面风格：画面铺满整屏，所有信息浮在画面上，统一用半透明毛玻璃底保证可读。
 * 底部节目条与频道列表同步出现/收起，不看时不遮挡画面。
 *
 * 4K/H.265 频道由 App 下层原生解码器出画，此层背景透明叠在上面。
 */
(function () {
    'use strict';
    if (window.__tvReady) return;

    var FOCUS = 'tv-focus';
    var TV = window.__tv = { idx: -1, listOpen: false };
    // 触屏层注册的「续命」回调：列表一打开就开始倒计时，手指一碰就重置
    var touchKeep = null;
    // App 内的 WebView 会带 IPTVApp 的 UA；浏览器里则是「网页端」，需要多一个鼠标入口
    var IS_APP = /IPTVApp/i.test(navigator.userAgent);

    /* 输入方式判定：按「指针精度」分，不按设备分。
       粗指针 + 有触点 = 触屏（手机 / 平板 / 触屏一体机）→ 走触屏逻辑；
       其余（盒子遥控器、电脑键鼠、接了鼠标的平板）= 遥控器 / 键鼠逻辑。
       两套逻辑共用同一个 tvNav 动作表，只是皮肤的按钮和触发方式不同。 */
    var COARSE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    var TOUCH = COARSE && (navigator.maxTouchPoints || 0) > 0;
    // 竖屏也走同一套皮肤（布局在下面 @media (orientation:portrait) 里单独适配），
    // 旋转交给系统按重力感应判断，转过去就是一个 resize + 重新排布。

    /* ==================== 样式 ==================== */
    var CSS = [
        /* —— 画面铺满整屏 —— */
        'html.tv,html.tv body{background:transparent!important;overflow:hidden!important;height:100%}',
        'html.tv .app{display:block!important;height:100%!important;overflow:hidden}',
        'html.tv .main{position:fixed!important;left:0;top:0;right:0;bottom:0;' +
            'display:block!important;background:transparent!important}',
        'html.tv .topbar{display:none!important}',
        'html.tv .player-wrap{position:absolute!important;left:0;top:0;right:0;bottom:0;' +
            'padding:0!important;height:100%!important;background:transparent!important}',
        'html.tv #video{width:100%!important;height:100%!important;max-height:none!important;' +
            'object-fit:contain!important;background:transparent!important;border-radius:0!important}',
        /* 切台定格帧（index.html 的 canvas）跟视频同框同比例，只是不要圆角 */
        'html.tv .zapfreeze{border-radius:0!important}',

        /* —— 左侧频道列表：默认收起，按键滑出 —— */
        /* 列表本身不用实心底：底色由下面的渐变遮罩提供，右侧自然融进画面 */
        'html.tv .sidebar{position:fixed!important;left:0!important;top:0!important;bottom:0!important;' +
            'width:33.34vw!important;min-width:0!important;height:100%!important;z-index:40;' +
            'background:transparent!important;border-right:0!important;box-shadow:none!important;' +
            'transform:translateX(-104%);' +
            'transition:transform .23s cubic-bezier(.22,.61,.36,1)}',
        'html.tv.list-open .sidebar{transform:translateX(0)}',

        /* —— 呼出列表时的压暗底 —— */
        /* 左浓右淡：前 70% 基本压死保证文字清晰，之后按「先快后慢」的曲线衰减，
           到画面 1/3 的边界时正好为 0，尾部很平缓，看不出硬边 */
        'html.tv .tv-scrim{position:fixed;left:0;top:0;bottom:0;width:33.34vw;z-index:29;' +
            'pointer-events:none;opacity:0;transition:opacity .2s ease;' +
            'background:linear-gradient(to right,' +
            'rgba(3,5,9,.978) 0%,rgba(3,5,9,.975) 34%,rgba(3,5,9,.968) 50%,' +
            'rgba(3,5,9,.952) 58%,rgba(3,5,9,.925) 64%,rgba(3,5,9,.888) 69%,' +
            'rgba(3,5,9,.842) 73.5%,rgba(3,5,9,.786) 77.5%,rgba(3,5,9,.722) 81%,' +
            'rgba(3,5,9,.648) 84.2%,rgba(3,5,9,.568) 86.8%,rgba(3,5,9,.482) 89.2%,' +
            'rgba(3,5,9,.400) 91.2%,rgba(3,5,9,.322) 92.9%,rgba(3,5,9,.248) 94.4%,' +
            'rgba(3,5,9,.180) 95.7%,rgba(3,5,9,.120) 96.8%,rgba(3,5,9,.072) 97.7%,' +
            'rgba(3,5,9,.036) 98.5%,rgba(3,5,9,.012) 99.2%,rgba(3,5,9,0) 100%)}',
        'html.tv.list-open .tv-scrim{opacity:1}',
        'html.tv .brand{padding:26px 22px 14px!important}',
        'html.tv .brand h1{font-size:19px!important}',
        'html.tv .searchwrap{padding:14px 18px 10px!important}',
        'html.tv .tabs{padding:2px 18px 12px!important}',

        /* —— 底部节目条：与列表同步出现，贴底单行 —— */
        'html.tv .ctrlbar{position:fixed!important;left:0!important;right:0!important;bottom:0!important;' +
            'height:auto!important;min-height:0!important;z-index:35;' +
            'padding:34px 40px 34px!important;border-top:0!important;' +
            'background:linear-gradient(to top,rgba(0,0,0,.90) 0%,rgba(0,0,0,.66) 52%,rgba(0,0,0,0) 100%)!important;' +
            'display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;' +
            'align-items:center!important;justify-content:space-between!important;gap:22px!important;' +
            'opacity:0;pointer-events:none;transform:translateY(14px);' +
            'transition:opacity .2s ease,transform .2s ease}',
        'html.tv.list-open .ctrlbar{opacity:1;pointer-events:auto;transform:none;' +
            'padding-left:calc(33.34vw + 34px)!important}',

        /* —— 底部只保留：当前节目 + 全屏 + 完整节目单按钮 —— */
        /* —— 底部只保留：当前节目 + 完整节目单按钮（全屏挪到右上角入口） —— */
        /* 遥控器有物理上下键，才把切台按钮收掉；触屏没有键，见下面 tv-touch 一段 */
        'html.tv:not(.tv-touch) #prevBtn,html.tv:not(.tv-touch) #nextBtn,' +
            'html.tv:not(.tv-touch) #favBtn,html.tv:not(.tv-touch) #fullBtn{display:none!important}',
        'html.tv .nowprog{order:1;flex:1 1 auto!important;min-width:0;margin:0!important;' +
            'justify-content:flex-start!important;gap:0!important;flex-wrap:nowrap!important;' +
            'overflow:hidden;font-size:15px!important}',
        'html.tv .nowprog .np.next{display:none!important}',   /* 只显示当前节目 */
        'html.tv .nowprog .np{max-width:100%!important;flex:0 1 auto!important}',
        /* 高度必须放开：网页版 .btn 写死了 height:34px，而这里 28px 的键帽 + 上下 padding
           一共 48px，撑不进去就会让三横线和文字顶出胶囊边框 */
        'html.tv #epgBtn{order:2;flex:0 0 auto!important;white-space:nowrap!important;' +
            'display:flex!important;align-items:center!important;' +
            'height:auto!important;min-height:48px!important;box-sizing:border-box!important;' +
            'font-size:15.5px!important;line-height:1.2!important;padding:9px 20px 9px 13px!important;' +
            'background:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,.09))!important;' +
            'border:1px solid rgba(255,255,255,.32)!important;' +
            'box-shadow:0 6px 20px rgba(0,0,0,.38);' +
            'border-radius:12px!important;color:#fff!important}',
        /* 按钮前的三横线改用 CSS 画成一个「键帽」小方块，一眼能认出是个按键 */
        'html.tv #epgBtn::before{content:"";display:inline-block;flex:0 0 auto;' +
            'width:32px;height:28px;margin-right:12px;border-radius:8px;' +
            'background:' +
            'linear-gradient(#fff,#fff) 50% 7px/16px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) 50% 13px/16px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) 50% 19px/16px 2px no-repeat,' +
            'rgba(7,10,16,.58);' +
            'box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.46),0 1px 4px rgba(0,0,0,.34)}',

        /* —— 半透明卡片，保证文字清晰 —— */
        'html.tv .np{background:rgba(255,255,255,.075)!important;' +
            'border:1px solid rgba(255,255,255,.11)!important;' +
            '-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);' +
            'box-shadow:0 8px 28px rgba(0,0,0,.34);border-radius:11px!important;padding:10px 16px!important}',
        'html.tv .np.cur{background:rgba(79,156,249,.20)!important;' +
            'border-color:rgba(79,156,249,.38)!important}',
        'html.tv .np-ti{font-size:16px!important}',
        'html.tv .np-tm{font-size:13.5px!important;padding:3px 9px!important}',
        'html.tv .np-lb{font-size:12px!important}',

        /* —— 列表项 —— */
        'html.tv .item{font-size:15px!important;padding:11px 12px!important;border-radius:9px!important;' +
            'text-shadow:0 1px 2px rgba(0,0,0,.62)}',
        /* 右侧让出一点余量，星星不落在渐变最淡的位置 */
        'html.tv .channellist{padding:0 30px 24px 14px!important}',
        /* 列表右侧落在渐变尾段，星星/计数提亮 + 加深色阴影，保证看得清 */
        'html.tv .item .star{color:rgba(255,255,255,.66)!important;' +
            'text-shadow:0 1px 3px rgba(0,0,0,.85)}',
        'html.tv .item .star.on{color:#ffc63d!important}',
        'html.tv .grouptitle{color:#c6cdd9!important;text-shadow:0 1px 2px rgba(0,0,0,.6)}',
        'html.tv .grouptitle .cnt,html.tv .subtitle .cnt{color:#8f97a5!important;' +
            'text-shadow:0 1px 2px rgba(0,0,0,.6)}',
        /* 分组三角用 CSS 画：▾ 这类字符在盒子的字体里会变成方块 */
        'html.tv .grouptitle .arrow,html.tv .subtitle .arrow{' +
            'width:0!important;height:0!important;font-size:0!important;line-height:0!important;' +
            'border-left:5px solid rgba(255,255,255,.55);border-top:4px solid transparent;' +
            'border-bottom:4px solid transparent;transform:rotate(90deg);margin-right:3px}',
        'html.tv .grouptitle.collapsed .arrow,html.tv .subtitle.collapsed .arrow{transform:rotate(0deg)}',

        /* —— 焦点态 —— */
        'html.tv .item.' + FOCUS + '{background:rgba(79,156,249,.26)!important;' +
            'box-shadow:inset 0 0 0 2px rgba(79,156,249,.95),0 4px 18px rgba(79,156,249,.20)}',
        'html.tv .btn.' + FOCUS + ',html.tv .epg-day.' + FOCUS + '{' +
            'box-shadow:inset 0 0 0 2px rgba(79,156,249,.95)}',

        /* —— 完整节目单：半透明玻璃 —— */
        'html.tv .epg-panel{background:rgba(12,14,18,.945)!important;' +
            '-webkit-backdrop-filter:blur(24px) saturate(140%);' +
            'backdrop-filter:blur(24px) saturate(140%);' +
            'border-top:1px solid rgba(255,255,255,.10);height:72vh!important;max-height:72vh!important;' +
            /* 节目单是模态的：压在列表（40）和底部条（35）之上，打开时不该被任何 UI 挡住 */
            'z-index:60!important}',
        'html.tv .epg-row,html.tv .epg-item{font-size:15px}',

        /* —— 统计信息面板：电视距离远，字和热区都要放大 —— */
        'html.tv .tvstats{width:min(640px,60vw);background:rgba(10,13,19,.66)}' +
        'html.tv .tvstats-hd{padding:11px 56px 10px}' +
        'html.tv .tvstats-ttl{font-size:15px}' +
        'html.tv .tvstats-x{width:38px;height:38px}' +
        'html.tv .tvstats-x svg{width:18px;height:18px}' +
        'html.tv .tvstats-bd{padding:9px 16px 11px}' +
        'html.tv .tvstats-row{grid-template-columns:88px minmax(0,1fr);font-size:13px;padding:2.5px 0}' +
        'html.tv .tvstats-row .k{font-size:12.5px}' +
        'html.tv .tvstats-row .v .spark{width:88px;height:20px}' +

        /* —— 提示 / 错误浮层半透明化 —— */
        'html.tv .errbox{background:rgba(24,26,32,.88)!important;' +
            '-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);' +
            'border:1px solid rgba(255,255,255,.12);border-radius:14px}',
        'html.tv .hint{background:rgba(12,14,18,.72)!important;' +
            '-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border-radius:14px}',
        /* 网页端的换台提示卡在电视端隐藏，电视走自己的 .tv-osd */
        'html.tv .playosd{display:none!important}',

        /* —— 切台提示条（OSD）—— */
        'html.tv .tv-osd{position:fixed;left:44px;bottom:46px;z-index:45;max-width:48vw;' +
            'padding:13px 24px 14px 13px;border-radius:16px;' +
            'background:rgba(8,10,15,.74);border:1px solid rgba(255,255,255,.10);' +
            '-webkit-backdrop-filter:blur(20px) saturate(130%);' +
            'backdrop-filter:blur(20px) saturate(130%);' +
            'box-shadow:0 18px 54px rgba(0,0,0,.55);' +
            'opacity:0;transform:translateY(10px);' +
            'transition:opacity .18s ease,transform .18s ease;pointer-events:none}',
        'html.tv .tv-osd.on{opacity:1;transform:none}',
        'html.tv .tv-osd .row{display:flex;align-items:center;gap:16px;min-width:0}',
        /* 台标：圆角小方块，图片按比例内缩，缺图时显示频道名缩写 */
        'html.tv .tv-osd .lg{flex:0 0 70px;width:70px;height:50px;border-radius:10px;' +
            'background:rgba(255,255,255,.10);border:1px solid rgba(255,255,255,.09);' +
            'display:flex;align-items:center;justify-content:center;overflow:hidden}',
        'html.tv .tv-osd .lg img{max-width:62px;max-height:44px;width:auto;height:auto;' +
            'object-fit:contain;display:none}',
        'html.tv .tv-osd .lg .t{display:none;font-size:12px;line-height:1.15;color:#dfe5ef;' +
            'text-align:center;word-break:break-all;padding:2px 3px}',
        'html.tv .tv-osd .bt{min-width:0;display:flex;flex-direction:column;justify-content:center}',
        'html.tv .tv-osd .n{display:block;font-size:25px;font-weight:600;letter-spacing:.3px;color:#fff;' +
            'line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        'html.tv .tv-osd .p{margin-top:8px;display:flex;align-items:center;gap:10px;' +
            'font-size:14.5px;color:#cdd5e1;min-width:0}',
        'html.tv .tv-osd .p .tm{flex:0 0 auto;font-variant-numeric:tabular-nums;font-size:12.5px;' +
            'font-weight:700;padding:2px 8px;border-radius:5px;' +
            'background:rgba(79,156,249,.24);color:#d3e6ff}',
        'html.tv .tv-osd .p .ti{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

        /* —— 顶部轻提示（收藏 / 再按一次返回）—— */
        'html.tv .tv-toast{position:fixed;left:50%;top:56px;transform:translate(-50%,-8px);z-index:60;' +
            'padding:12px 26px;border-radius:12px;background:rgba(8,10,15,.84);' +
            'border:1px solid rgba(255,255,255,.13);color:#fff;font-size:15px;white-space:nowrap;' +
            '-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);' +
            'box-shadow:0 12px 34px rgba(0,0,0,.45);opacity:0;pointer-events:none;' +
            'transition:opacity .18s ease,transform .18s ease}',
        'html.tv .tv-toast.on{opacity:1;transform:translate(-50%,0)}',

        /* —— 网页端专属：右上角「全屏 / 频道」入口（App 有遥控器，不需要）—— */
        'html.tv .tv-entry{position:fixed;right:44px;top:42px;z-index:50;display:flex;align-items:center;gap:10px;' +
            'opacity:0;transform:translateY(-8px);pointer-events:none;' +
            'transition:opacity .2s ease,transform .2s ease}',
        'html.tv .tv-entry.on{opacity:1;transform:none;pointer-events:auto}',
        'html.tv .tv-entry .tv-chip{display:flex;align-items:center;gap:10px;' +
            'padding:11px 20px 11px 13px;border-radius:14px;color:#fff;font-size:15.5px;font-weight:600;' +
            'background:rgba(8,10,15,.62);border:1px solid rgba(255,255,255,.16);' +
            '-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);' +
            'box-shadow:0 12px 34px rgba(0,0,0,.42);cursor:pointer;user-select:none;' +
            'transition:background .15s,border-color .15s,transform .15s}',
        'html.tv .tv-entry .tv-chip:hover{background:rgba(10,13,19,.76);border-color:rgba(255,255,255,.34)}',
        'html.tv .tv-entry .tv-chip:active{transform:scale(.97)}',
        'html.tv .tv-entry .ic{flex:0 0 auto;width:30px;height:26px;border-radius:8px;' +
            'background:' +
            'linear-gradient(#fff,#fff) 50% 6px/14px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) 50% 12px/14px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) 50% 18px/14px 2px no-repeat,' +
            'rgba(7,10,16,.58);' +
            'box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.46)}',
        /* 全屏图标：四个角，用 8 段渐变拼出来（不依赖字体符号，盒子上也不会缺字） */
        'html.tv .tv-entry .ic.fs{width:26px;height:22px;border-radius:0;background:' +
            'linear-gradient(#fff,#fff) left top/8px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) left top/2px 8px no-repeat,' +
            'linear-gradient(#fff,#fff) right top/8px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) right top/2px 8px no-repeat,' +
            'linear-gradient(#fff,#fff) left bottom/8px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) left bottom/2px 8px no-repeat,' +
            'linear-gradient(#fff,#fff) right bottom/8px 2px no-repeat,' +
            'linear-gradient(#fff,#fff) right bottom/2px 8px no-repeat;' +
            'box-shadow:none}',
        'html.tv.list-open .tv-entry{opacity:0!important;pointer-events:none!important}',

        /* —— 网页端底色：App 下面垫着原生视频层所以透明，浏览器里必须自己铺深色，
              否则流断了/加载中会露出白底 —— */
        'html.tv-web,html.tv-web body{background:#05070b!important}',
        'html.tv-web #video{background:#05070b!important}',

        /* 触屏上没有「控制栏显隐」这回事，页面留下的浮动「频道」入口也收掉 */
        'html.tv #floatMenu{display:none!important}',

        /* ==================== 触屏皮肤：手机 / 平板 ==================== */
        /* 触屏没有物理按键，把切台按钮还回来，并按手指尺寸放大 */
        'html.tv-touch{-webkit-tap-highlight-color:transparent}',
        'html.tv-touch #prevBtn,html.tv-touch #nextBtn,html.tv-touch #fullBtn{' +
            'display:inline-flex!important;align-items:center!important;justify-content:center!important;' +
            'flex:0 0 auto!important;height:auto!important;min-height:46px!important;' +
            'padding:0 20px!important;font-size:15px!important;border-radius:12px!important}',
        'html.tv-touch #prevBtn{order:2}',
        'html.tv-touch #nextBtn{order:3}',
        'html.tv-touch #epgBtn{order:4}',
        'html.tv-touch #fullBtn{order:5}',
        /* App 自己就是沉浸式全屏，再来个全屏按钮没意义 */
        'html.tv-touch.tv-app #fullBtn{display:none!important}',
        /* 触屏上「键帽」图标没有含义，去掉图标只留文字，按钮也放大 */
        'html.tv-touch #epgBtn::before{display:none!important}',
        'html.tv-touch #epgBtn{min-height:46px!important;padding:9px 20px!important;' +
            'font-size:15px!important;border-radius:12px!important}',
        'html.tv-touch .ctrlbar{padding:14px 18px 16px!important;gap:12px!important}',
        'html.tv-touch.list-open .ctrlbar{padding-left:calc(33.34vw + 18px)!important}',
        /* 收藏在列表里点星星就行，底部这条占地方还挤节目信息 */
        'html.tv-touch #favBtn{display:none!important}',
        'html.tv-touch .nowprog{font-size:14px!important}',
        'html.tv-touch .np{padding:9px 14px!important}',
        /* 手机横屏（<1000px）：节目信息留不出宽度，干脆只留按钮，靠左下角的切台提示显示台名 */
        '@media (max-width:999px){' +
            'html.tv-touch .nowprog{display:none!important}' +
            'html.tv-touch .ctrlbar{justify-content:flex-end!important}}',
        /* 更窄的横屏：按钮收一圈 padding，保证一排放得下 */
        '@media (max-width:820px){' +
            'html.tv-touch #prevBtn,html.tv-touch #nextBtn,html.tv-touch #epgBtn,html.tv-touch #fullBtn{' +
            'padding:0 12px!important;font-size:14px!important}' +
            'html.tv-touch .ctrlbar{gap:8px!important}}',
        /* 列表项给足手指点击高度 */
        'html.tv-touch .item{padding:14px 12px!important;font-size:16px!important}',
        /* 触屏底部条会浮在列表上方：给列表垫出空间，最后几个频道才滚得出来 */
        'html.tv-touch .channellist{padding-bottom:110px!important}',
        /* 列表开着时给底部条垫一层，避免按钮和画面文字粘在一起 */
        'html.tv-touch .ctrlbar{background:linear-gradient(to top,' +
            'rgba(0,0,0,.94) 0%,rgba(0,0,0,.72) 58%,rgba(0,0,0,0) 100%)!important}',

        /* ==================== 竖屏（手机 / 平板立着拿） ==================== */
        /* 画面按 contain 居中、上下留黑。抽屉留一条右边，好点空白收起。 */
        '@media (orientation:portrait){' +
            /* 手机竖屏 84vw≈330，11 寸平板竖屏封顶 420，别让抽屉在宽屏上薄成一条 */
            'html.tv-touch .sidebar{width:min(84vw,420px)!important;min-width:0!important;' +
                /* 竖屏别再通顶：做成一张浮卡，最多占 2/3 屏高，下半截把画面还给你 */
                'top:0!important;bottom:auto!important;' +
                'height:66vh!important;max-height:66vh!important;' +
                'border-radius:0 0 22px 0!important;overflow:hidden!important;' +
                /* 底色挪到卡片自己身上：半透明 + 毛玻璃，能透出画面又不影响读字 */
                'background:rgba(9,12,18,.76)!important;' +
                '-webkit-backdrop-filter:blur(24px) saturate(125%)!important;' +
                'backdrop-filter:blur(24px) saturate(125%)!important;' +
                'border-right:1px solid rgba(255,255,255,.09)!important;' +
                'border-bottom:1px solid rgba(255,255,255,.09)!important;' +
                'box-shadow:0 20px 50px rgba(0,0,0,.46)!important}' +
            /* 卡片自带底色了，通高的渐变遮罩（电视端那条 + 网页端 m-scrim）只会把
               下半截画面一起压黑，竖屏一律不用 */
            'html.tv-touch .tv-scrim{display:none!important}' +
            'html.tv-touch .m-scrim{display:none!important}' +
            /* 卡片不再盖住底部条，列表底部就不用再垫 110px */
            'html.tv-touch .channellist{padding-bottom:22px!important;' +
                /* 卡片只有 2/3 屏高，最后一行难免半截：底部渐隐，比硬切一刀好看 */
                '-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 26px),transparent 100%)!important;' +
                'mask-image:linear-gradient(to bottom,#000 calc(100% - 26px),transparent 100%)!important}' +
            /* 竖屏窗口金贵：头部收一圈，把高度让给频道 */
            'html.tv-touch .brand{padding:16px 16px 10px!important}' +
            'html.tv-touch .brand h1{font-size:17px!important}' +
            'html.tv-touch .searchwrap{padding:10px 12px 6px!important}' +
            'html.tv-touch .tabs{padding:2px 12px 8px!important}' +
            /* 竖屏上下本来就有黑边，底部条直接常显：随手就能切台，不用先呼出列表 */
            'html.tv-touch .ctrlbar{opacity:1!important;pointer-events:auto!important;transform:none!important;' +
                'flex-wrap:nowrap!important;gap:8px!important;justify-content:center!important;' +
                'padding:26px 10px calc(11px + env(safe-area-inset-bottom))!important}' +
            'html.tv-touch #prevBtn,html.tv-touch #nextBtn,html.tv-touch #epgBtn,html.tv-touch #fullBtn{' +
                'flex:1 1 0!important;min-width:0!important;max-width:260px!important;padding:0 6px!important;' +
                'font-size:13.5px!important;white-space:nowrap!important}' +
            /* 竖屏挤不进节目信息，交给切台提示；重点留给按钮 */
            'html.tv-touch .nowprog{display:none!important}' +
            /* 列表打开时抽屉会盖住底部条，别让 padding 参与排版 */
            'html.tv-touch.list-open .ctrlbar{padding-left:10px!important}' +
            /* 完整节目单同样封在 2/3 屏内，透明度再降一点 */
            'html.tv-touch .epg-panel{height:66vh!important;max-height:66vh!important;' +
                'background:rgba(10,13,19,.90)!important}' +
            'html.tv-touch .item{padding:16px 14px!important;font-size:16.5px!important}' +
            /* 统计面板在竖屏下按手机宽度来，别用电视那套大字宽表 */
            'html.tv-touch .tvstats{width:min(400px,calc(100vw - 36px))!important;max-height:62vh!important;' +
                'background:rgba(10,13,19,.58)!important}' +
            'html.tv-touch .tvstats-row{grid-template-columns:64px minmax(0,1fr)!important;' +
                'font-size:11.5px!important;padding:1.5px 0!important;gap:6px!important}' +
            'html.tv-touch .tvstats-x{width:30px!important;height:30px!important}' +
            'html.tv-touch .tvstats-hd{padding:8px 40px 7px!important}' +
            /* 值用小一号等宽字：Mime / 源地址这种长串才不至于从中间断开 */
            'html.tv-touch .tvstats-row .v{font-size:10.5px!important}' +
            'html.tv-touch .tvstats-row .v .spark{width:56px!important;height:16px!important}' +
            /* 切台提示往上抬，落在底部条上方 */
            'html.tv-touch .tv-osd{left:14px!important;right:14px!important;bottom:100px!important;' +
                'max-width:none!important;padding:11px 16px!important}' +
            'html.tv-touch .tv-osd .n{font-size:19px!important}' +
            '}'
    ].join('\n');

    function injectStyle() {
        if (document.getElementById('tv-style')) return;
        var st = document.createElement('style');
        st.id = 'tv-style';
        st.type = 'text/css';
        st.appendChild(document.createTextNode(CSS));
        (document.head || document.documentElement).appendChild(st);
    }

    /* ==================== 基础工具 ==================== */
    function channels() {
        var all = document.querySelectorAll('.item');
        var out = [];
        for (var i = 0; i < all.length; i++) {
            var r = all[i].getBoundingClientRect();
            if (r.width > 4 && r.height > 4) out.push(all[i]);
        }
        return out;
    }

    function focusedIndex(arr) {
        for (var i = 0; i < arr.length; i++) {
            if (arr[i].classList.contains(FOCUS)) return i;
        }
        return -1;
    }

    function paint(arr, i) {
        for (var k = 0; k < arr.length; k++) arr[k].classList.remove(FOCUS);
        if (i < 0 || i >= arr.length) return;
        var el = arr[i];
        el.classList.add(FOCUS);
        TV.idx = i;
        try {
            el.scrollIntoView({ block: 'center' });
        } catch (e) {
            el.scrollIntoView();
        }
    }

    function remember(name) {
        try { localStorage.setItem('tv_last', name); } catch (e) { }
    }

    function lastChannel() {
        try { return localStorage.getItem('tv_last'); } catch (e) { return null; }
    }

    function epgPanel() {
        var p = document.getElementById('epgPanel');
        return (p && p.classList.contains('show')) ? p : null;
    }

    /* ==================== 列表开关 ==================== */
    /* 正在播的台可能落在上次折叠起来的分组里（列表里根本没有它的可见行），
       呼出前先逐层点开，否则焦点只能落回第一行，看起来像跳台了 */
    function expandToPlaying() {
        for (var n = 0; n < 3; n++) {
            var act = document.querySelector('.item.active');
            if (!act || act.getBoundingClientRect().height > 4) return;
            // 往上找到真正把它藏起来的那个盒子（sub-body / grp-body 带 display:none）
            var box = act.parentNode;
            while (box && box !== document.body &&
                   getComputedStyle(box).display !== 'none') box = box.parentNode;
            var title = box && box.previousElementSibling;
            if (!title || !title.classList ||
                !(title.classList.contains('grouptitle') || title.classList.contains('subtitle'))) return;
            title.click();                      // 走页面自己的折叠逻辑，状态也会存下来
        }
    }

    function openList() {
        if (TV.listOpen) return;
        TV.listOpen = true;
        hideOsd();                                   // 切台提示会让位给列表
        document.documentElement.classList.add('list-open');
        if (touchKeep) touchKeep();                   // 触屏：开始「不碰就收起」的倒计时

        expandToPlaying();

        // 呼出时把焦点落在正在看的频道上，省得每次从头找。
        // 先看正在播的那一行：触屏点选切台不经过遥控器，FOCUS 可能还停在上次的位置
        var arr = channels();
        var i = -1, k;
        for (k = 0; k < arr.length; k++) {
            if (arr[k].classList.contains('active')) { i = k; break; }
        }
        if (i < 0) i = focusedIndex(arr);
        if (i < 0) {
            var cur = lastChannel();
            if (cur) {
                for (k = 0; k < arr.length; k++) {
                    if (arr[k].getAttribute('data-name') === cur) { i = k; break; }
                }
            }
        }
        paint(arr, i < 0 ? 0 : i);
    }

    function closeList() {
        if (!TV.listOpen) return;
        TV.listOpen = false;
        document.documentElement.classList.remove('list-open');
    }

    function playingName() {
        var el = document.querySelector('.item.active');
        return el ? el.getAttribute('data-name') : lastChannel();
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    /* ==================== 提示条 / 轻提示 ==================== */
    var osdEl = null, osdTimer = 0;
    function hideOsd() {
        if (osdEl) osdEl.classList.remove('on');
        clearTimeout(osdTimer);
    }

    /* 台标文件名 -> 图片地址（已经是完整地址就直接用） */
    function logoSrc(logo) {
        if (!logo) return '';
        if (/^(https?:)?\/\//.test(logo)) return logo;
        var dir = location.pathname.replace(/[^\/]*$/, '');
        return dir + 'logo/' + encodeURIComponent(logo) + '.png';
    }

    /* 没有台标图时用频道名缩写占位：CCTV6电影 -> CCTV6 */
    function shortName(name) {
        var s = String(name == null ? '' : name);
        var m = s.match(/^(CCTV|CGTN|CETV|CHC)-?(\d+)/i);
        if (m) return m[1].toUpperCase() + m[2];
        return s.length > 4 ? s.slice(0, 4) : s;
    }

    function showOsd(name, prog, logo) {
        if (!osdEl) {
            osdEl = document.createElement('div');
            osdEl.className = 'tv-osd';
            document.body.appendChild(osdEl);
        }
        var short = esc(shortName(name));
        var src = logoSrc(logo);
        var lg = '<span class="lg">' +
            (src ? '<img alt="">' : '') +
            '<span class="t"' + (src ? '' : ' style="display:block"') + '>' + short + '</span>' +
            '</span>';

        var html = '<div class="row">' + lg + '<span class="bt">' +
            '<span class="n">' + esc(name || '') + '</span>';
        if (prog && prog.ti) {
            html += '<span class="p">' +
                (prog.tm ? '<span class="tm">' + esc(prog.tm) + '</span>' : '') +
                '<span class="ti">' + esc(prog.ti) + '</span></span>';
        }
        html += '</span></div>';
        osdEl.innerHTML = html;

        // 图片加载成功才显示，失败回退到缩写文字
        var img = osdEl.querySelector('.lg img');
        if (img) {
            var txt = osdEl.querySelector('.lg .t');
            img.onload = function () {
                img.style.display = 'block';
                if (txt) txt.style.display = 'none';
            };
            img.onerror = function () {
                img.style.display = 'none';
                if (txt) { txt.style.display = 'block'; txt.textContent = shortName(name); }
            };
            img.src = src;
        }

        osdEl.classList.add('on');
        clearTimeout(osdTimer);
        osdTimer = setTimeout(function () { osdEl.classList.remove('on'); }, 2600);
    }

    var toastEl = null, toastTimer = 0;
    window.tvToast = function (text) {
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'tv-toast';
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = text;
        toastEl.classList.add('on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, 2000);
    };

    /* ==================== 上下键直接切台 ==================== */
    function nowProgInfo() {
        var cur = document.querySelector('#nowProg .np.cur');
        if (!cur) return null;
        var tm = cur.querySelector('.np-tm');
        var ti = cur.querySelector('.np-ti');
        return { tm: tm ? tm.textContent : '', ti: ti ? ti.textContent : '' };
    }

    function zap(dir) {
        var api = window.tvPlayerApi;
        if (api && api.step) {
            api.step(dir);
        } else {
            // 兜底：直接点相邻频道
            var arr = channels(), cur = playingName(), i = -1;
            for (var k = 0; k < arr.length; k++) {
                if (arr[k].getAttribute('data-name') === cur) { i = k; break; }
            }
            if (!arr.length) return;
            if (i < 0) i = 0;
            arr[(i + dir + arr.length) % arr.length].click();
        }
        // 节目信息是切台后异步更新的，稍等再取
        setTimeout(osdForCurrent, 160);
    }

    /* 按当前正在播的频道弹一次提示条（台标 + 频道名 + 节目） */
    function osdForCurrent() {
        var el = document.querySelector('.item.active');
        var name = (el && el.getAttribute('data-name')) || playingName() ||
            (document.getElementById('nowTitle') || {}).textContent;
        var logo = (el && el.getAttribute('data-logo')) || '';
        if (!logo) {
            // 列表被搜索过滤掉时，退回到正在播放区域的台标图
            var ni = document.querySelector('#nowLogo img');
            if (ni) logo = ni.getAttribute('src') || '';
        }
        if (name) showOsd(name, nowProgInfo(), logo);
    }

    /* ==================== 右键收藏 / 取消收藏 ==================== */
    function toggleCurFav() {
        // 列表里选中了哪台就收哪台；没选中时退回正在播放的频道
        var arr = channels();
        var i = focusedIndex(arr);
        var n = (i >= 0 && arr[i]) ? arr[i].getAttribute('data-name') : playingName();
        if (!n) return;
        var on;
        var api = window.tvPlayerApi;
        if (api && api.toggleFav) {
            on = api.toggleFav(n);
        } else {
            var star = document.querySelector('.item.active .star');
            if (!star) return;
            star.click();
            on = !!document.querySelector('.item.active .star.on');
        }
        // 列表重绘后焦点会丢，落回正在看的频道
        var arr = channels();
        for (var i = 0; i < arr.length; i++) {
            if (arr[i].getAttribute('data-name') === n) { paint(arr, i); break; }
        }
        window.tvToast(on ? '已收藏 · ' + n : '已取消收藏 · ' + n);
    }

    /* ==================== 网页端：鼠标 / 键盘入口 ==================== */
    /* App 里有遥控器，网页端只有键鼠，所以补一个「频道」入口 + 点画面呼出列表 */
    function installWebAffordances() {
        // 和电视端一样不要原生控件条，画面保持纯净
        var v = document.querySelector('video');
        if (v) v.removeAttribute('controls');

        // 右上角「全屏 / 频道」入口：动鼠标才浮出来
        var entry = document.createElement('div');
        entry.className = 'tv-entry';
        entry.innerHTML =
            '<div class="tv-chip tv-fs" title="全屏（F）"><span class="ic fs"></span><span>全屏</span></div>' +
            '<div class="tv-chip tv-ch" title="频道列表"><span class="ic"></span><span>频道</span></div>';
        document.body.appendChild(entry);
        entry.querySelector('.tv-fs').addEventListener('click', function (e) {
            e.stopPropagation();
            toggleFull();
        });
        entry.querySelector('.tv-ch').addEventListener('click', function (e) {
            e.stopPropagation();
            if (TV.listOpen) closeList(); else openList();
        });

        var hideTimer = 0, lastPoke = 0;
        function insideEntry(x, y) {
            var r = entry.getBoundingClientRect();
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        }
        function poke(x, y) {
            if (TV.listOpen) return;
            entry.classList.add('on');
            clearTimeout(hideTimer);
            // 指针正停在按钮上就别计时，否则手刚放上去它自己就消失了。
            // 用坐标命中判断而不是 :hover —— mousemove 会反复重建计时器，靠 CSS 会被覆盖。
            if (x != null && insideEntry(x, y)) return;
            hideTimer = setTimeout(function () { entry.classList.remove('on'); }, 2800);
        }
        document.addEventListener('mousemove', function (e) {
            // 在按钮上的移动不节流，保证一直保活
            if (insideEntry(e.clientX, e.clientY)) { poke(e.clientX, e.clientY); return; }
            var now = Date.now();
            if (now - lastPoke < 150) return;
            lastPoke = now;
            poke(e.clientX, e.clientY);
        });
        poke();

        // 点画面：列表没开→呼出，已开→收起；点列表项播完自动收起
        document.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('.tv-entry') || t.closest('.tvstats')) return;
            if (t.closest('.sidebar')) {
                // 点星星收藏、点分组标题折叠时保持列表不动
                if (t.closest('.item') && !t.closest('.star')) setTimeout(closeList, 80);
                return;
            }
            if (t.closest('.ctrlbar') || t.closest('.epg-panel')) return;   // 底部条 / 节目单自己处理
            if (window.tvStats && window.tvStats.isOpen()) { window.tvStats.close(); return; }
            if (TV.listOpen) { closeList(); return; }
            if (t.closest('video') || t.closest('.player-wrap')) openList();
        });

        // 键盘：F 全屏，M 节目单，P 暂停（方向键 / 回车由上面的键位表接管）
        document.addEventListener('keydown', function (e) {
            var k = e.key;
            if (k === 'f' || k === 'F') { e.preventDefault(); toggleFull(); return; }
            if (k === 'm' || k === 'M') { e.preventDefault(); window.tvNav('epg'); return; }
            if (k === 'p' || k === 'P') { e.preventDefault(); window.tvNav('playpause'); }
            if (k === 'i' || k === 'I') { e.preventDefault(); if (window.tvStatsToggle) window.tvStatsToggle(); return; }
            if (k === 'Escape') {
                if (window.tvStats && window.tvStats.isOpen()) { e.preventDefault(); window.tvStats.close(); }
                return;
            }
        });

        // 双击画面：进 / 退全屏。单击已经开过列表了，双击时先收起来免得挡画面
        document.addEventListener('dblclick', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('.sidebar') || t.closest('.ctrlbar') ||
                t.closest('.epg-panel') || t.closest('.tv-entry')) return;
            if (!(t.closest('video') || t.closest('.player-wrap'))) return;
            e.preventDefault();
            if (TV.listOpen) closeList();
            toggleFull();
        });

        // 底部条的「全屏」按钮：网页里接管。页面原来的逻辑会去全屏 video 元素，
        // 那样列表 / 提示卡都被挡在画面外，所以改成整页全屏。
        var fb = document.getElementById('fullBtn');
        if (fb) fb.onclick = function (e) { e.stopPropagation(); toggleFull(); };

        // 浏览器拦了自动播放：页面自己会弹「点击开始播放」，这里不管
    }

    /* ==================== 触屏：点按 + 手势 ==================== */
    /* 动作表和遥控器完全一致，只是把「按键」换成手指：
       点画面 = 呼出列表（等于遥控器确认键）；横向右滑 = 拉出列表；
       列表左滑 / 点画面空白 = 收起；点列表项 = 切台；点星星 = 收藏。 */
    function installTouchAffordances() {
        var v = document.querySelector('video');
        if (v) v.removeAttribute('controls');

        // 底部条「全屏」：页面原本让 video 自己全屏，列表和提示卡会留在画面外，
        // 统一改成整页全屏（和网页端入口一致）
        var fb = document.getElementById('fullBtn');
        if (fb) fb.onclick = function (e) { e.stopPropagation(); toggleFull(); };

        /* 触屏没有「鼠标移开」，列表靠「一段时间没碰就自己收起」隐藏。
           手指一碰就续命，正在翻列表不会被打断。 */
        var hideTimer = 0;
        function keepAlive() {
            clearTimeout(hideTimer);
            if (!TV.listOpen) return;
            hideTimer = setTimeout(function () { if (TV.listOpen) closeList(); }, 8000);
        }
        touchKeep = keepAlive;

        var x0 = 0, y0 = 0, t0 = 0, moved = false, lastTap = 0, inPanel = false;
        /* 长按画面（600ms 不动）呼出统计信息：手机上没有右键，这是最自然的入口 */
        var lpTimer = 0, lpFired = false;
        function cancelLongPress() { clearTimeout(lpTimer); lpTimer = 0; }
        document.addEventListener('touchstart', function (e) {
            var t = e.touches[0];
            if (!t) return;
            x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); moved = false;
            // 列表 / 底部条 / 节目单里的横滑是它们自己的事（比如节目单横向翻日期）
            var el = e.target;
            inPanel = !!(el && el.closest && (el.closest('.sidebar') || el.closest('.ctrlbar') || el.closest('.epg-panel') || el.closest('.tvstats')));
            keepAlive();
            cancelLongPress(); lpFired = false;
            if (!inPanel) {
                lpTimer = setTimeout(function () {
                    lpFired = true;
                    window.__tvTapAt = Date.now();     // 让页面的单击回调跳过这一次
                    if (window.tvStatsToggle) window.tvStatsToggle();
                }, 600);
            }
        }, { passive: true });

        document.addEventListener('touchmove', function (e) {
            var t = e.touches[0];
            if (!t) return;
            if (Math.abs(t.clientX - x0) > 12 || Math.abs(t.clientY - y0) > 12) { moved = true; cancelLongPress(); }
        }, { passive: true });

        document.addEventListener('touchend', function (e) {
            var t = e.changedTouches[0];
            if (!t) return;
            keepAlive();
            cancelLongPress();
            if (lpFired) { lpFired = false; window.__tvTapAt = Date.now(); return; }   // 长按已处理，别再当单击
            if (!moved || inPanel) return;            // 没滑动 / 面板内滑动：交给 click 或面板自己
            var dx = t.clientX - x0, dy = t.clientY - y0;
            if (Date.now() - t0 > 800) return;        // 慢慢拖多半是在滚列表
            if (Math.abs(dy) > 90) return;            // 竖向手势留给音量 / 亮度
            /* 横向滑不在乎起点：手机左边缘是系统的返回手势区，从边上来会先被系统吃掉。
               滑动已被本层消化：给页面的手势层留个记号，
               否则它 290ms 后还会按「单击」再切一次列表，刚拉出来又被关掉 */
            if (dx > 60) { window.__tvTapAt = Date.now(); openList(); return; }      // 往右划：拉出列表
            if (dx < -55 && TV.listOpen) { window.__tvTapAt = Date.now(); closeList(); return; }
        }, { passive: true });

        // 用捕获阶段：先决定「要不要动列表」，再让列表项自己的点击去切台
        document.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('.tvstats')) return;                     // 统计面板自己的按钮 / 滚动
            if (t.closest('.epg-panel')) return;                  // 完整节目单自己处理
            if (t.closest('.tv-entry')) return;
            if (t.closest('.sidebar')) {
                // 点星星收藏、点分组标题折叠时保持列表不动
                if (t.closest('.item') && !t.closest('.star')) setTimeout(closeList, 90);
                return;
            }
            if (t.closest('.ctrlbar')) {
                // 触屏上切台后就别让列表继续挡着画面
                if (t.closest('#prevBtn') || t.closest('#nextBtn')) setTimeout(closeList, 160);
                keepAlive();
                return;
            }
            if (!(t.closest('video') || t.closest('.player-wrap'))) return;
            // 页面的手势层已经处理过的点按（它 preventDefault 了，不会再出 click）
            if (Date.now() - (window.__tvTapAt || 0) < 500) return;

            // 统计面板开着：点画面先把它收掉，不抢着开列表
            if (window.tvStats && window.tvStats.isOpen()) { window.tvStats.close(); return; }

            // 双击画面：网页里切全屏（App 本来就是全屏，不需要）
            var now = Date.now();
            var dbl = now - lastTap < 320;
            lastTap = now;
            if (dbl && !IS_APP) { closeList(); toggleFull(); return; }

            if (TV.listOpen) { closeList(); return; }
            openList();
        }, true);
    }

    /* 全屏切换：整页全屏优先（列表和提示卡还能用），移动端不支持时退回视频原生全屏 */
    function toggleFull() {
        var d = document.documentElement;
        var v = document.querySelector('video');
        if (document.fullscreenElement || document.webkitFullscreenElement) {
            (document.exitFullscreen || document.webkitExitFullscreen || function () { }).call(document);
            return;
        }
        var mobile = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
        // iOS Safari 只认 video.webkitEnterFullscreen
        if (mobile && v && v.webkitEnterFullscreen && !d.requestFullscreen) {
            try { v.webkitEnterFullscreen(); return; } catch (err) { }
        }
        if (d.requestFullscreen) {
            d.requestFullscreen().catch(function () {
                if (v && v.webkitEnterFullscreen) { try { v.webkitEnterFullscreen(); } catch (err) { } }
            });
        } else if (d.webkitRequestFullscreen) {
            d.webkitRequestFullscreen();
        } else if (v && v.webkitEnterFullscreen) {
            v.webkitEnterFullscreen();
        }
    }

    /* ==================== 按键分发 ==================== */
    window.tvNav = function (cmd) {
        var arr = channels();
        var i = focusedIndex(arr);
        var panel = epgPanel();

        /* —— 统计信息面板：确认 / 返回 / 左右 / MENU 先把它收掉 ——
           上下键放行，可以一边切台一边看码率变化 */
        if (window.tvStats && window.tvStats.isOpen()) {
            if (cmd === 'back' || cmd === 'ok' || cmd === 'epg' || cmd === 'left' || cmd === 'right') {
                window.tvStats.close();
                return true;
            }
        }

        /* —— 完整节目单打开时 —— */
        if (panel) {
            if (cmd === 'up' || cmd === 'down') {
                var lst = document.getElementById('epgList');
                if (lst) lst.scrollTop += (cmd === 'up' ? -160 : 160);
                return true;
            }
            if (cmd === 'back' || cmd === 'ok' || cmd === 'left' || cmd === 'right' || cmd === 'epg') {
                var c = document.getElementById('epgClose');
                if (c) c.click();
                return true;
            }
            return true;
        }

        /* —— 确认键 —— */
        if (cmd === 'ok') {
            if (!TV.listOpen) { openList(); return true; }   // 呼出列表
            if (i >= 0 && arr[i]) {
                var n = arr[i].getAttribute('data-name');
                if (n) remember(n);
                arr[i].click();
                closeList();                                  // 选定后收起，回到满屏
            }
            return true;
        }

        /* —— 右键：列表没开→呼出列表；列表已开→收藏/取消收藏当前频道 —— */
        if (cmd === 'right') {
            if (!TV.listOpen) openList();
            else toggleCurFav();
            return true;
        }

        /* —— 左键：收起列表 —— */
        if (cmd === 'left') {
            if (TV.listOpen) closeList();
            return true;
        }

        /* —— 上下：列表没开→直接切台；列表已开→选台 —— */
        if (cmd === 'up' || cmd === 'down') {
            if (!TV.listOpen) {
                zap(cmd === 'up' ? -1 : 1);
                return true;
            }
            if (!arr.length) return true;
            if (i < 0) {
                // 列表刚被重建（比如搜索过滤）导致焦点丢失，先落回正在看的频道
                var cur = playingName();
                if (cur) {
                    for (var k = 0; k < arr.length; k++) {
                        if (arr[k].getAttribute('data-name') === cur) { i = k; break; }
                    }
                }
                paint(arr, i < 0 ? 0 : i);
                return true;
            }
            paint(arr, cmd === 'up' ? Math.max(0, i - 1) : Math.min(arr.length - 1, i + 1));
            return true;
        }

        /* —— MENU：完整节目单 —— */
        if (cmd === 'epg') {
            closeList();
            var b = document.getElementById('epgBtn');
            if (b) { b.click(); return true; }
            return false;
        }

        /* —— 播放 / 暂停 —— */
        if (cmd === 'playpause') {
            if (window.__tvNativeMode) return true;           // 4K 原生播放时不接管
            var v = document.querySelector('video');
            if (v) {
                if (v.paused) { try { v.play(); } catch (e) { } }
                else { try { v.pause(); } catch (e) { } }
            }
            return true;
        }

        /* —— 返回：先收列表，没有可收的交给 App 退出 —— */
        if (cmd === 'back') {
            if (TV.listOpen) { closeList(); return true; }
            return false;
        }

        return false;
    };

    /* ==================== 记住用户实际点过的频道 ==================== */
    document.addEventListener('click', function (e) {
        var el = e.target;
        while (el && el !== document.body) {
            if (el.classList && el.classList.contains('item')) {
                var n = el.getAttribute('data-name');
                if (n) remember(n);
                return;
            }
            el = el.parentNode;
        }
    }, true);

    /* ==================== 启动：满屏 + 续播上次频道 ==================== */
    injectStyle();
    var rootEl = document.documentElement;
    rootEl.classList.add('tv');
    rootEl.classList.add(TOUCH ? 'tv-touch' : 'tv-remote');
    if (IS_APP) rootEl.classList.add('tv-app');
    if (!IS_APP) rootEl.classList.add('tv-web');

    /* 两套操作逻辑二选一：触屏走手势层，其余走「遥控器 / 鼠标」层。
       遥控器按键始终认（底部那套 tvNav 命令不受皮肤影响），
       所以给平板接个遥控器也照样能上下切台。 */
    if (TOUCH) {
        installTouchAffordances();
    } else if (!IS_APP) {
        installWebAffordances();
    }

    // 呼出列表时垫在侧栏下面的渐变遮罩（左浓右淡，画面 1/3 处完全透明）
    if (!document.querySelector('.tv-scrim')) {
        var scrim = document.createElement('div');
        scrim.className = 'tv-scrim';
        document.body.appendChild(scrim);
    }

    var tries = 0;
    var timer = setInterval(function () {
        var arr = channels();
        if (!arr.length) {
            if (++tries > 40) clearInterval(timer);
            return;
        }
        clearInterval(timer);

        // 列表保持收起，直接全屏出画
        closeList();

        // 页面加载时已经续播上次的台了，就别再点一次（重复点会让流重连）
        var act = document.querySelector('.item.active');
        if (act) {
            remember(act.getAttribute('data-name'));
        } else {
            var last = lastChannel();
            var pick = 0;
            if (last) {
                for (var i = 0; i < arr.length; i++) {
                    if (arr[i].getAttribute('data-name') === last) { pick = i; break; }
                }
            }
            arr[pick].click();
        }
        // 网页端：起播后弹一下提示条，让人知道已经播上了
        if (!IS_APP) setTimeout(osdForCurrent, 1100);
    }, 300);

    /* ==================== 兜底：绕过 Activity 直接投递的按键 ==================== */
    var KEYMAP = {
        38: 'up', 40: 'down', 37: 'left', 39: 'right',
        13: 'ok', 8: 'back', 82: 'epg', 179: 'playpause'
    };
    /* 确认键：短按照旧（抬手时执行），按住 620ms 呼出统计信息。
       App（盒子）里这些按键由 MainActivity 直接吞掉，走的是原生那条长按；这里管浏览器 / 电视浏览器。 */
    var okHoldTimer = 0, okHoldFired = false;
    window.addEventListener('keydown', function (e) {
        var a = document.activeElement;
        if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;   // 正在输入，放行
        var cmd = KEYMAP[e.keyCode];
        if (!cmd) return;
        e.preventDefault();
        e.stopPropagation();
        if (cmd === 'ok') {
            if (e.repeat) return;
            clearTimeout(okHoldTimer);
            okHoldFired = false;
            okHoldTimer = setTimeout(function () {
                okHoldFired = true;
                if (window.tvStatsToggle) window.tvStatsToggle();
            }, 620);
            return;
        }
        if (window.tvNav) window.tvNav(cmd);
    }, true);

    window.addEventListener('keyup', function (e) {
        if (KEYMAP[e.keyCode] !== 'ok') return;
        clearTimeout(okHoldTimer);
        if (okHoldFired) { okHoldFired = false; return; }     // 长按已经处理过
        if (window.tvNav) window.tvNav('ok');
    }, true);

    window.__tvReady = true;
})();
