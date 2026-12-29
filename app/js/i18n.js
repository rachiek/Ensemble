import { api } from "./api.js";
import { toast } from "./dom.js";
import { beginProfileEdit, emit, endProfileEdit, patch, state } from "./state.js";

export const LANG_STORAGE_KEY = "ens_lang";

export const TRANSLATIONS = {
  en: {
    "meta.title": "Ensemble — AI Stylist",
    "brand.subtitle": "AI stylist · private fitting room",
    "nav.stylist": "Stylist",
    "nav.wardrobe": "Wardrobe",
    "nav.saved": "Saved",
    "nav.look": "Look",
    "nav.views_aria": "Views",
    "nav.mobile_aria": "Mobile navigation",
    "header.budget_label": "Budget",
    "header.budget_title": "Set your per-outfit budget",
    "header.fit_sizes": "Fit & Sizes",
    "header.fit_sizes_title": "Measurements, fit & style notes",
    "header.settings_title": "Settings",
    "header.lang_toggle_title": "Switch language (עברית / English)",
    "header.lang_toggle_aria": "Switch language to Hebrew",

    "chat.eyebrow": "At your service",
    "chat.headline_html": "“Tell me where you're going.<br /><em>I'll dress you for it.</em>”",
    "chat.intro_body": "Real pieces from live Israeli & global shops, sized to your measurements and styled to your budget.",
    "chat.model_banner_title": "Connect a model to start styling.",
    "chat.model_banner_body": "Add an API key or finish prompt2bot setup in Settings.",
    "chat.model_banner_btn": "Add key",
    "chat.placeholder": "Ask for a look, a colour, a second opinion…",
    "chat.send_aria": "Send message",
    "chat.hint_suffix": "· Enter to send · Shift + Enter for a new line",
    "chat.plans_link": "Plans",
    "chat.clear_link": "Clear chat",
    "chat.you": "You",
    "chat.stylist_label": "Stylist",
    "chat.daily_limit_label": "Daily limit",
    "chat.open_settings": "Open settings",
    "chat.retry": "Retry",
    "chat.see_plus": "See Plus plan",
    "chat.p2b_owner_setup": "Finish the prompt2bot connection in Settings: add the bot ID and publish the tools.",
    "chat.p2b_visitor_wait": "The stylist is getting ready — please check back in a moment.",
    "chat.p2b_error": "Could not connect to the stylist right now. Try again in a moment.",
    "chat.p2b_owner_toast": "Finish the prompt2bot connection in Settings first.",
    "chat.p2b_visitor_toast": "The stylist isn't ready yet — please try again shortly.",
    "chat.p2b_connecting": "Connecting to the stylist — one moment…",
    "chat.p2b_reconnecting": "Reconnecting to the stylist…",
    "chat.p2b_setup_needed": "Stylist · setup needed",
    "chat.p2b_reset_toast": "Started a new prompt2bot conversation.",
    "chat.limit_fallback": "You've reached today's stylist message limit. Come back tomorrow or join the Plus waitlist.",
    "chat.typing_0": "reading the room",
    "chat.typing_1": "pulling pieces",
    "chat.typing_2": "balancing textures",
    "chat.typing_3": "checking the budget",
    "chat.typing_4": "laying out the look",
    "chat.typing_p2b_0": "connecting to prompt2bot",
    "chat.typing_p2b_1": "opening the encrypted thread",
    "chat.action_searched": "Searched “{query}”",
    "chat.action_added_one": "1 piece saved",
    "chat.action_added_many": "{count} pieces saved",
    "chat.action_outfit": "Look updated",
    "chat.action_profile": "Brief updated",

    "wardrobe.eyebrow": "Live catalog",
    "wardrobe.title": "Find a piece",
    "wardrobe.search_placeholder": "Search stores or paste a product link…",
    "wardrobe.search_preferred_placeholder_one": "Search 1 preferred store or paste a product link…",
    "wardrobe.search_preferred_placeholder_many": "Search {count} preferred stores or paste a product link…",
    "wardrobe.search_all_placeholder_one": "Search 1 store or paste a product link…",
    "wardrobe.search_all_placeholder_many": "Search {count} stores or paste a product link…",
    "wardrobe.store_aria": "Store",
    "wardrobe.all_stores": "All stores",
    "wardrobe.all_stores_count": "All stores ({count})",
    "wardrobe.preferred_stores_opt": "My preferred stores ({count})",
    "wardrobe.count_preferred": "{preferred} preferred · {total} stores",
    "wardrobe.count_stores_one": "1 store",
    "wardrobe.count_stores_many": "{count} stores",
    "wardrobe.search_btn": "Search",
    "wardrobe.import_btn": "Import",
    "wardrobe.importing_btn": "Importing…",
    "wardrobe.empty_title": "Search the live rail or paste a link.",
    "wardrobe.empty_body": "Type keywords to search connected shops, or paste any product URL to import it straight onto your look.",
    "wardrobe.searching": "Searching the live rail…",
    "wardrobe.no_results": "Nothing matched in the connected shops. Try a broader term or paste a product link.",
    "wardrobe.results_fallback_one": "No matches in your preferred stores — showing 1 piece across {shops} other local store(s) · prices live",
    "wardrobe.results_fallback_many": "No matches in your preferred stores — showing {count} pieces across {shops} other local store(s) · prices live",
    "wardrobe.results_preferred_one": "1 piece from your preferred stores ({shops} store(s)) · prices live",
    "wardrobe.results_preferred_many": "{count} pieces from your preferred stores ({shops} store(s)) · prices live",
    "wardrobe.results_all": "{count} pieces across {shops} store(s) · prices live",
    "wardrobe.add_to_look": "Add to the look",
    "wardrobe.already_on_board": "Already on the board",
    "wardrobe.already_on_board_toast": "Already on the board.",
    "wardrobe.added_to_look_toast": "{title} added to the look.",
    "wardrobe.added_to_wardrobe_toast": "Piece added to your wardrobe.",
    "wardrobe.imported_toast": "{title} imported and placed on the look.",
    "wardrobe.type_keyword_toast": "Type a keyword or paste a product link.",
    "wardrobe.paste_link_toast": "Paste a product link first.",
    "wardrobe.save_to_buy_title": "Save this piece to buy",
    "wardrobe.remove_saved_title": "Remove from saved pieces",
    "wardrobe.from": "from",

    "saved.eyebrow": "The shopping list",
    "saved.title": "Saved pieces",
    "saved.count_one": "1 piece",
    "saved.count_many": "{count} pieces",
    "saved.empty_title": "Nothing saved yet.",
    "saved.empty_body": "Save pieces from your look or the Wardrobe and they'll collect here with a running total.",
    "saved.total_label": "Total to buy",
    "saved.clear_btn": "Clear saved pieces",
    "saved.visitor_hint": "Saved to your private session",
    "saved.on_look": "On look",
    "saved.add_look": "+ Look",
    "saved.already_on_look_title": "Already on the look",
    "saved.already_on_look_toast": "Already on the look.",
    "saved.add_look_title": "Add to the look to compare it",
    "saved.removed_toast": "Removed from saved pieces.",
    "saved.cleared_toast": "Saved pieces cleared.",
    "saved.saved_toast": "Saved for your shopping list.",
    "saved.set_price_title": "Set the price you see at {store}",
    "saved.store_fallback": "the store",

    "buy.shop": "Shop",
    "buy.cart": "Cart",
    "buy.add_to_cart": "Add to cart",
    "buy.add_size_cart_title": "Add size {size} to the shop's cart",
    "buy.add_cart_title": "Add to the shop's cart",
    "buy.add_size_board_cart_title": "Add size {size} to cart",
    "buy.shop_aria": "Shop {title}",

    "board.eyebrow": "The look",
    "board.default_empty_title": "An unwritten edit",
    "board.default_active_title": "The current edit",
    "board.view_aria": "Board view",
    "board.view_cards": "Cards",
    "board.view_mannequin": "Mannequin",
    "board.colour_story": "colour story",
    "board.saved_looks": "Saved looks",
    "board.saved_looks_hint": "Tap a look to load it",
    "board.empty_title": "Your board is clear.",
    "board.empty_body_html": "Ask the stylist for a look, or add pieces from the Wardrobe.<br />They'll be arranged here as cards.",
    "board.outfit_total": "Outfit total",
    "board.no_budget_set": "no budget set",
    "board.of_budget": "of {budget}",
    "board.budget_no_cap_html": "No cap yet — <button type=\"button\" class=\"text-link\" data-open-budget>set a budget</button>.",
    "board.budget_over": "Over by {amount} — ask the stylist to swap something.",
    "board.budget_remaining": "{amount} remaining — room for an accessory.",
    "board.palette": "Palette",
    "board.size_notes": "Size notes",
    "board.empty_sizes": "Add pieces to see size matches from your measurements.",
    "board.also_consider": " · also consider {alt}",
    "board.save_look": "Save look",
    "board.clear": "Clear",
    "board.save": "Save",
    "board.saved": "Saved",
    "board.size_prefix": "Size {size}",
    "board.size_empty": "Size —",
    "board.no_size_data": "This piece has no size data",
    "board.size_price_store": "Size {size} at store: {price}",
    "board.price_varies": "Price varies by size",
    "board.remove_from_board": "Remove from board",
    "board.edit_price_title": "Edit price if it differs in store",
    "board.edit_price_prompt": "Price you see in your store app ({currency}).\nLeave empty to go back to the live price.",
    "board.invalid_price_toast": "Enter a valid price.",
    "board.price_set_toast": "Price set to {price} — totals updated.",
    "board.price_restored_toast": "Live price restored.",
    "board.save_piece_title": "Save this piece",
    "board.board_full_toast": "The board holds eight pieces — clear one first.",
    "board.added_toast": "Added to the board.",
    "board.cleared_toast": "Board cleared.",
    "board.untitled_look": "Untitled look",
    "board.look_num": "Look {num}",
    "board.piece_one": "1 piece",
    "board.piece_many": "{count} pieces",
    "board.removed_suffix": " · {count} removed",
    "board.ai_look_badge": "AI look",
    "board.put_back_title": "Put {title} back on the board",
    "board.delete_look_title": "Delete saved look",
    "board.save_empty_toast": "Add pieces to the board before saving a look.",
    "board.save_prompt": "Name this look — you can jump back to it any time.",
    "board.look_updated_toast": "Updated \"{label}\".",
    "board.look_saved_toast": "Saved \"{label}\" to your looks.",
    "board.look_loaded_toast": "Back to \"{label}\".",
    "board.your_saved_look": "your saved look",
    "board.this_look": "this look",
    "board.delete_look_confirm": "Remove \"{label}\" from saved looks? Your board will stay as it is.",
    "board.look_deleted_toast": "Removed from saved looks.",

    "mannequin.unlimited_owner": "Unlimited previews · Owner",
    "mannequin.remaining_one": "{remaining} of 1 daily preview remaining",
    "mannequin.remaining_many": "{remaining} of {limit} daily previews remaining",
    "mannequin.status_busy": "Dressing the mannequin — usually 15–40 seconds.",
    "mannequin.status_global_limit": "Today's site-wide mannequin cap is reached.",
    "mannequin.status_user_limit": "Daily mannequin preview limit reached.",
    "mannequin.status_error_owner": "Render failed — try again or check image settings.",
    "mannequin.status_error_visitor": "Render failed — try again in a moment.",
    "mannequin.status_render": "AI render · {model} · {ago}",
    "mannequin.status_ready_one": "1 piece ready to render.",
    "mannequin.status_ready_many": "{count} pieces ready to render.",
    "mannequin.status_unavailable": "Mannequin renders are currently unavailable.",
    "mannequin.status_off": "Mannequin renders are off.",
    "mannequin.status_no_provider": "Choose an image provider in Settings to render this look.",
    "mannequin.status_no_key": "Add an image key in Settings to render this look.",
    "mannequin.redressing": "Redressing…",
    "mannequin.badge": "AI render",
    "mannequin.regenerate": "Regenerate",
    "mannequin.download": "Download",
    "mannequin.limit_kicker": "Daily limit reached",
    "mannequin.limit_global_title": "Today's studio preview cap ({count}/day) is full.",
    "mannequin.limit_user_title_one": "You've used today's 1 mannequin preview.",
    "mannequin.limit_user_title_many": "You've used today's {count} mannequin previews.",
    "mannequin.join_waitlist": "Join Plus waitlist",
    "mannequin.back_to_cards": "Back to cards",
    "mannequin.error_kicker": "Render failed",
    "mannequin.error_title": "The mannequin didn't come back.",
    "mannequin.try_again": "Try again",
    "mannequin.check_image_settings": "Check image settings",
    "mannequin.kicker": "The whole outfit, together",
    "mannequin.inactive_title": "Mannequin renders aren't active right now.",
    "mannequin.inactive_hint": "Switch back to Cards to review every piece, price and size recommendation.",
    "mannequin.view_cards": "View cards",
    "mannequin.ready_title": "One outfit, one photograph.",
    "mannequin.ready_hint_one": "Dresses a studio mannequin in 1 piece from your board. Cached until the look changes.",
    "mannequin.ready_hint_many": "Dresses a studio mannequin in all {count} pieces from your board. Cached until the look changes.",
    "mannequin.generate_btn": "Generate the look",
    "mannequin.add_first_toast": "Add a piece to the board first.",
    "mannequin.cached_toast": "Loaded cached mannequin.",
    "mannequin.ready_toast": "Mannequin ready.",
    "mannequin.limit_fallback": "You've reached today's {count} free mannequin previews. Come back tomorrow or join the Plus waitlist for 20/day.",
    "mannequin.refresh_failed_toast": "Couldn't refresh the render. The reason is on the board.",
    "mannequin.render_failed_toast": "Couldn't render the look. The reason is on the board.",
    "time.just_now": "just now",
    "time.min_ago": "{n} min ago",
    "time.h_ago": "{n} h ago",
    "time.d_ago": "{n} d ago",

    "profile.eyebrow": "Your fit",
    "profile.title": "Fit & sizes",
    "profile.close_aria": "Close",
    "profile.units_aria": "Units",
    "profile.unit_cm": "Centimetres",
    "profile.unit_in": "Inches",
    "profile.gender": "Gender",
    "profile.gender_neutral": "Unisex / any",
    "profile.gender_female": "Women",
    "profile.gender_male": "Men",
    "profile.age_range": "Age range",
    "profile.optional": "optional",
    "profile.not_specified": "Not specified",
    "profile.fit_pref": "Fit preference",
    "profile.fit_fitted": "Close to the body",
    "profile.fit_regular": "True to size",
    "profile.fit_relaxed": "Relaxed",
    "profile.fit_oversized": "Oversized",
    "profile.style_vibe": "Style vibe",
    "profile.pick_up_to_2": "optional · pick up to 2",
    "profile.preferred_stores": "Preferred stores",
    "profile.stores_hint_all": "optional · all stores",
    "profile.stores_hint_all_count": "optional · all {count} stores",
    "profile.stores_hint_selected": "optional · {count} selected",
    "profile.clear": "Clear",
    "profile.height": "Height",
    "profile.bust": "Bust / chest",
    "profile.waist": "Waist",
    "profile.hips": "Hips",
    "profile.inseam": "Inseam",
    "profile.shoulder": "Shoulder",
    "profile.underbust": "Underbust",
    "profile.shoe_size": "Shoe size",
    "profile.love_label": "What you love",
    "profile.love_placeholder": "e.g. Minimal, but I like one sculptural piece. Muted colours. Nothing fussy.",
    "profile.avoid_label": "To avoid",
    "profile.avoid_placeholder": "e.g. yellow, spaghetti straps, polyester",
    "profile.reset_average": "Reset to average",
    "profile.save_fit": "Save fit",
    "profile.saved_toast": "Fit & sizes saved — recommendations updated.",
    "profile.reset_toast": "Reset — remember to save.",

    "vibe.Everyday": "Everyday",
    "vibe.Smart": "Smart",
    "vibe.Night out": "Night out",
    "vibe.Minimalist": "Minimalist",
    "vibe.Streetwear": "Streetwear",

    "budget.eyebrow": "The budget",
    "budget.title": "Per-outfit budget",
    "budget.spend_label": "Spend per outfit",
    "budget.note": "Prices use your currency from Settings. Leave the amount empty to shop without a cap.",
    "budget.clear": "Clear budget",
    "budget.save": "Save budget",
    "budget.set_toast": "Budget set to {amount}.",
    "budget.cleared_toast": "Budget cleared.",

    "settings.eyebrow_visitor": "Preferences",
    "settings.title_visitor": "Shops & region",
    "settings.eyebrow_owner": "Owner settings",
    "settings.title_owner": "Studio & shops",
    "settings.tab_shops": "Shops",
    "settings.tab_engine": "Stylist & Mannequin",
    "settings.tab_region": "Region",
    "settings.region_label": "Region & currency",
    "settings.country_label": "Shopping country",
    "settings.currency_label": "Display currency",
    "settings.language_label": "Language",
    "settings.lang_he": "עברית (Hebrew)",
    "settings.lang_en": "English",
    "settings.region_note": "Defaults to Israel · ₪. Changing country switches the connected shop catalog.",
    "settings.plan_label": "Plan & daily limits",
    "settings.plan_owner": "Owner · Unlimited",
    "settings.plan_owner_quota": "Unlimited previews & messages · Studio today: {used}/{limit} mannequins",
    "settings.plan_tier": "{tier} plan",
    "settings.plan_quota": "{mRem}/{mLim} mannequin previews · {cRem}/{cLim} messages left today",
    "settings.plans_btn": "Plans",
    "settings.preferred_stores": "Preferred stores",
    "settings.preferred_note_selected_one": "Prioritizing 1 preferred store first (falls back to other local shops if nothing matches).",
    "settings.preferred_note_selected_many": "Prioritizing {count} preferred stores first (falls back to other local shops if nothing matches).",
    "settings.preferred_note_all_one": "Searching 1 store. Pick favorites to prioritize them first.",
    "settings.preferred_note_all_many": "Searching all {count} stores. Pick favorites to prioritize them first.",
    "settings.connected_shops": "Connected shops",
    "settings.vendor_domain_placeholder": "shop.example.com",
    "settings.vendor_name_placeholder": "Name (optional)",
    "settings.add_btn": "Add",
    "settings.checking_btn": "Checking…",
    "settings.shopify_note": "Add any Shopify store with a public product feed to include it in search.",
    "settings.disconnect_title": "Disconnect",
    "settings.owner_signin": "Owner sign in",
    "settings.owner_password_placeholder": "Owner password",
    "settings.signin_btn": "Sign in",
    "settings.signing_in_btn": "Signing in…",
    "settings.signed_in_owner": "Signed in as owner",
    "settings.signout_owner": "Sign out (owner)",
    "settings.signing_out_btn": "Signing out…",
    "settings.country_switched_toast": "Shops switched to {country} ({currency}).",
    "settings.currency_switched_toast": "Prices now shown in {currency}.",
    "settings.language_switched_toast": "Language switched to English.",
    "settings.enter_domain_toast": "Enter a shop domain.",
    "settings.shop_connected_toast": "Shop connected.",
    "settings.shop_disconnected_toast": "Shop disconnected.",
    "settings.preferred_error_toast": "Could not update preferred stores.",
    "settings.reset_chat_confirm": "Clear the whole conversation?",
    "settings.chat_cleared_toast": "Conversation cleared.",
    "settings.signed_in_toast": "Signed in as owner.",
    "settings.signed_out_toast": "Signed out.",
    "settings.enter_owner_pw": "Enter the owner password.",
    "settings.incorrect_pw": "Incorrect password.",

    "plans.eyebrow": "Plans & daily limits",
    "plans.title_html": "Style at your <em>pace.</em>",
    "plans.badge_current": "Current plan",
    "plans.badge_starter": "Starter",
    "plans.badge_default": "Shopper default",
    "plans.badge_coming_soon": "Coming soon",
    "plans.free_name": "Free",
    "plans.plus_name": "Plus",
    "plans.forever": "forever",
    "plans.per_month": "/ month",
    "plans.mannequins_per_day": "mannequin previews / day",
    "plans.messages_per_day": "stylist messages / day",
    "plans.free_feat_3": "Live local & US store search with personal sizing",
    "plans.free_feat_4": "Cached mannequin looks are always free",
    "plans.plus_feat_3": "Unlimited saved looks",
    "plans.plus_feat_4": "Early access when Ensemble Plus opens",
    "plans.waitlist_label": "Plus waitlist",
    "plans.waitlist_body": "Want more daily mannequin previews and styling chats? Leave your email and we'll invite you first when Plus opens.",
    "plans.waitlist_placeholder": "you@example.com",
    "plans.waitlist_btn": "Join Plus waitlist",
    "plans.waitlist_joining": "Joining…",
    "plans.waitlist_already": "You're already on the Plus waitlist — we'll email you as soon as it opens.",
    "plans.waitlist_joined": "You're on the Plus waitlist — we'll email you as soon as Plus opens.",
    "plans.waitlist_already_toast": "Already on the Plus waitlist.",
    "plans.waitlist_joined_toast": "Added to the Plus waitlist.",
    "plans.waitlist_invalid": "Enter a valid email address.",
    "plans.waitlist_failed_toast": "Could not join waitlist.",
    "plans.usage_owner": "Signed in as owner (unlimited). Site-wide mannequins today: {used} of {limit}.",
    "plans.usage_shopper": "Today on Free: {mUsed} / {mLim} mannequin previews used · {cUsed} / {cLim} stylist messages used. Resets daily at midnight UTC.",
    "plans.usage_default": "Free includes {mLim} mannequin previews and {cLim} stylist messages per day.",

    "ob.step_1_nav": "Where & who",
    "ob.step_2_nav": "Quick fit",
    "ob.step_3_nav": "Budget & vibe",
    "ob.step_4_nav": "Stores",
    "ob.skip_aria": "Skip onboarding",
    "ob.step1_eyebrow": "Step 1 of 4 · Where & who",
    "ob.step1_title_html": "Welcome to the <em>fitting room.</em>",
    "ob.step1_sub": "A few quick picks so your stylist pulls the right shops, currency and cuts — ~25 seconds, private to your session.",
    "ob.where_label": "Where are you shopping?",
    "ob.language_label": "Language",
    "ob.country_il_name": "Israel",
    "ob.country_il_sub": "ILS · Israeli & local shops",
    "ob.country_us_name": "United States",
    "ob.country_us_sub": "USD · US shops",
    "ob.shopping_for": "Shopping for",
    "ob.gender_female": "Women",
    "ob.gender_male": "Men",
    "ob.gender_neutral": "Unisex",
    "ob.age_range": "Age range",
    "ob.step2_eyebrow": "Step 2 of 4 · Quick fit",
    "ob.step2_title_html": "Dial in <em>your fit.</em>",
    "ob.step2_sub": "Everything here is optional — fill in what you know, skip what you don't.",
    "ob.fit_label": "Fit preference",
    "ob.fit_fitted": "Fitted",
    "ob.fit_regular": "Regular",
    "ob.fit_relaxed": "Relaxed",
    "ob.shoe_size": "Shoe size",
    "ob.measurements": "Measurements",
    "ob.in_unit": "in {unit}",
    "ob.step3_eyebrow": "Step 3 of 4 · Budget & vibe",
    "ob.step3_title_html": "Set the <em>tone &amp; spend.</em>",
    "ob.step3_sub": "Your stylist will build complete looks under this cap and match your aesthetic.",
    "ob.budget_label": "Per-outfit budget",
    "ob.vibe_label": "Style vibe",
    "ob.pick_1_2": "optional · pick 1–2",
    "ob.step4_eyebrow": "Step 4 of 4 · Favorite stores",
    "ob.step4_title_html": "Pick your <em>favorite stores.</em>",
    "ob.stores_sub_count": "Pick your favorite stores — or skip to shop all {count} stores.",
    "ob.stores_sub_generic": "Pick your favorite stores — or skip to shop all local stores.",
    "ob.stores_label": "Favorite stores",
    "ob.stores_selected": "{count} selected",
    "ob.stores_all_count": "All {count} stores",
    "ob.stores_all": "All stores",
    "ob.stores_note": "Your stylist and search will prioritize these first, and fall back to other local shops if nothing matches.",
    "ob.back": "← Back",
    "ob.skip": "Skip for now",
    "ob.next": "Continue →",
    "ob.finish": "Meet my stylist",
    "ob.saving": "Saving brief…",
    "ob.ready_toast": "Your stylist brief is ready.",
    "ob.save_error_toast": "Could not save your preferences.",

    "loader.opening": "Opening the fitting room…",
    "loader.failed": "The fitting room could not open.",
    "loader.server_error": "Could not reach the server.",

    "country.IL": "Israel",
    "country.US": "United States",

    "category.dress": "dress",
    "category.top": "top",
    "category.bottom": "bottom",
    "category.outerwear": "outerwear",
    "category.shoes": "shoes",
    "category.bag": "bag",
    "category.accessory": "accessory",
  },

  he: {
    "meta.title": "Ensemble — סטייליסט AI",
    "brand.subtitle": "סטייליסט AI · חדר מדידה פרטי",
    "nav.stylist": "סטייליסט",
    "nav.wardrobe": "חיפוש פריטים",
    "nav.saved": "שמורים",
    "nav.look": "הלוק שלי",
    "nav.views_aria": "תצוגות",
    "nav.mobile_aria": "ניווט מובייל",
    "header.budget_label": "תקציב",
    "header.budget_title": "הגדרת תקציב ללוק",
    "header.fit_sizes": "מידות וגזרה",
    "header.fit_sizes_title": "מידות גוף, העדפת גזרה וסגנון",
    "header.settings_title": "הגדרות",
    "header.lang_toggle_title": "החלפת שפה (עברית / English)",
    "header.lang_toggle_aria": "Switch language to English",

    "chat.eyebrow": "לשירותך",
    "chat.headline_html": "״ספרי לי לאן יוצאים.<br /><em>אני אלביש אותך לזה.</em>״",
    "chat.intro_body": "פריטים אמיתיים מחנויות ישראליות ובינלאומיות אונליין, מותאמים למידות ולתקציב שלך.",
    "chat.model_banner_title": "חברו מודל כדי להתחיל לעצב לוקים.",
    "chat.model_banner_body": "הוסיפו מפתח API או השלימו את חיבור prompt2bot בהגדרות.",
    "chat.model_banner_btn": "הוספת מפתח",
    "chat.placeholder": "בקשי לוק, צבע, או חוות דעת שנייה…",
    "chat.send_aria": "שליחת הודעה",
    "chat.hint_suffix": "· Enter לשליחה · Shift + Enter לשורה חדשה",
    "chat.plans_link": "תוכניות",
    "chat.clear_link": "ניקוי צ׳אט",
    "chat.you": "את/ה",
    "chat.stylist_label": "סטייליסט",
    "chat.daily_limit_label": "מכסה יומית",
    "chat.open_settings": "פתיחת הגדרות",
    "chat.retry": "ניסיון חוזר",
    "chat.see_plus": "לתוכנית Plus",
    "chat.p2b_owner_setup": "יש להשלים את החיבור ל-prompt2bot בהגדרות: להוסיף Bot ID ולפרסם כלים.",
    "chat.p2b_visitor_wait": "הסטייליסט מתארגן — נסו שוב בעוד רגע.",
    "chat.p2b_error": "לא הצלחנו להתחבר לסטייליסט כרגע. נסו שוב בעוד רגע.",
    "chat.p2b_owner_toast": "יש להשלים קודם את חיבור prompt2bot בהגדרות.",
    "chat.p2b_visitor_toast": "הסטייליסט עדיין לא מוכן — נסו שוב בעוד רגע.",
    "chat.p2b_connecting": "מתחברים לסטייליסט — רגע אחד…",
    "chat.p2b_reconnecting": "מתחברים מחדש לסטייליסט…",
    "chat.p2b_setup_needed": "סטייליסט · נדרשת הגדרה",
    "chat.p2b_reset_toast": "נפתחה שיחה חדשה עם הסטייליסט.",
    "chat.limit_fallback": "הגעת למכסת ההודעות היומית לסטייליסט. אפשר לחזור מחר או להצטרף לרשימת ההמתנה ל-Plus.",
    "chat.typing_0": "קורא את הווייב",
    "chat.typing_1": "שולף פריטים מהחנויות",
    "chat.typing_2": "מאזן טקסטורות וגזרות",
    "chat.typing_3": "בודק שהכול בתקציב",
    "chat.typing_4": "מרכיב לך את הלוק",
    "chat.typing_p2b_0": "מתחבר לסטייליסט",
    "chat.typing_p2b_1": "פותח שיחה מאובטחת",
    "chat.action_searched": "חיפשתי ״{query}״",
    "chat.action_added_one": "פריט 1 נוסף",
    "chat.action_added_many": "{count} פריטים נוספו",
    "chat.action_outfit": "הלוק עודכן",
    "chat.action_profile": "הפרופיל עודכן",

    "wardrobe.eyebrow": "קטלוג חי",
    "wardrobe.title": "חיפוש פריטים",
    "wardrobe.search_placeholder": "חיפוש בחנויות או הדבקת קישור למוצר…",
    "wardrobe.search_preferred_placeholder_one": "חיפוש בחנות מועדפת אחת או הדבקת קישור…",
    "wardrobe.search_preferred_placeholder_many": "חיפוש ב-{count} חנויות מועדפות או הדבקת קישור…",
    "wardrobe.search_all_placeholder_one": "חיפוש בחנות אחת או הדבקת קישור…",
    "wardrobe.search_all_placeholder_many": "חיפוש ב-{count} חנויות או הדבקת קישור…",
    "wardrobe.store_aria": "חנות",
    "wardrobe.all_stores": "כל החנויות",
    "wardrobe.all_stores_count": "כל החנויות ({count})",
    "wardrobe.preferred_stores_opt": "החנויות המועדפות שלי ({count})",
    "wardrobe.count_preferred": "{preferred} מועדפות · {total} חנויות",
    "wardrobe.count_stores_one": "חנות 1",
    "wardrobe.count_stores_many": "{count} חנויות",
    "wardrobe.search_btn": "חיפוש",
    "wardrobe.import_btn": "ייבוא",
    "wardrobe.importing_btn": "מייבא…",
    "wardrobe.empty_title": "חפשו פריטים או הדביקו קישור.",
    "wardrobe.empty_body": "הקלידו מילות חיפוש (בעברית או באנגלית) לחיפוש בחנויות המחוברות, או הדביקו קישור למוצר כדי להוסיף אותו ישר ללוק.",
    "wardrobe.searching": "מחפשים בחנויות בזמן אמת…",
    "wardrobe.no_results": "לא נמצאו תוצאות בחנויות המחוברות. נסו חיפוש רחב יותר או הדביקו קישור למוצר.",
    "wardrobe.results_fallback_one": "לא נמצאו התאמות בחנויות המועדפות — מוצג פריט 1 מ-{shops} חנויות מקומיות אחרות · מחירים חיים",
    "wardrobe.results_fallback_many": "לא נמצאו התאמות בחנויות המועדפות — מוצגים {count} פריטים מ-{shops} חנויות מקומיות אחרות · מחירים חיים",
    "wardrobe.results_preferred_one": "פריט 1 מהחנויות המועדפות שלך ({shops} חנויות) · מחירים חיים",
    "wardrobe.results_preferred_many": "{count} פריטים מהחנויות המועדפות שלך ({shops} חנויות) · מחירים חיים",
    "wardrobe.results_all": "{count} פריטים מ-{shops} חנויות · מחירים חיים",
    "wardrobe.add_to_look": "הוסף ללוק",
    "wardrobe.already_on_board": "כבר נמצא בלוק",
    "wardrobe.already_on_board_toast": "הפריט כבר נמצא בלוק.",
    "wardrobe.added_to_look_toast": "{title} נוסף ללוק.",
    "wardrobe.added_to_wardrobe_toast": "הפריט נוסף לארון שלך.",
    "wardrobe.imported_toast": "{title} יובא והוצב על הלוק.",
    "wardrobe.type_keyword_toast": "הקלידו מילת חיפוש או הדביקו קישור למוצר.",
    "wardrobe.paste_link_toast": "הדביקו קישור למוצר תחילה.",
    "wardrobe.save_to_buy_title": "שמירה לרשימת הקניות",
    "wardrobe.remove_saved_title": "הסרה מהשמורים",
    "wardrobe.from": "החל מ-",

    "saved.eyebrow": "רשימת הקניות",
    "saved.title": "פריטים שמורים",
    "saved.count_one": "פריט 1",
    "saved.count_many": "{count} פריטים",
    "saved.empty_title": "עדיין אין פריטים שמורים.",
    "saved.empty_body": "שמרו פריטים מהלוק או מחיפוש הפריטים והם יתאספו כאן עם סיכום מחיר כולל.",
    "saved.total_label": "סה״כ לקנייה",
    "saved.clear_btn": "ניקוי שמורים",
    "saved.visitor_hint": "נשמר בסשן הפרטי שלך",
    "saved.on_look": "בלוק",
    "saved.add_look": "+ ללוק",
    "saved.already_on_look_title": "כבר נמצא בלוק",
    "saved.already_on_look_toast": "הפריט כבר נמצא בלוק.",
    "saved.add_look_title": "הוסף ללוק כדי לראות בשילוב",
    "saved.removed_toast": "הוסר מהשמורים.",
    "saved.cleared_toast": "רשימת השמורים נוקתה.",
    "saved.saved_toast": "נשמר לרשימת הקניות שלך.",
    "saved.set_price_title": "עדכון המחיר שמופיע ב-{store}",
    "saved.store_fallback": "החנות",

    "buy.shop": "קנה בחנות",
    "buy.cart": "לעגלה",
    "buy.add_to_cart": "הוסף לעגלה",
    "buy.add_size_cart_title": "הוסף מידה {size} לעגלת החנות",
    "buy.add_cart_title": "הוסף לעגלת החנות",
    "buy.add_size_board_cart_title": "הוסף מידה {size} לעגלה",
    "buy.shop_aria": "קניית {title}",

    "board.eyebrow": "הלוק שלי",
    "board.default_empty_title": "הלוק הבא שלך",
    "board.default_active_title": "הלוק הנוכחי",
    "board.view_aria": "תצוגת לוח",
    "board.view_cards": "כרטיסים",
    "board.view_mannequin": "תצוגת בובה",
    "board.colour_story": "סיפור צבעים",
    "board.saved_looks": "לוקים שמורים",
    "board.saved_looks_hint": "לחיצה לטעינת לוק",
    "board.empty_title": "הלוח שלך מוכן.",
    "board.empty_body_html": "בקשו מהסטייליסט להרכיב לוק, או הוסיפו פריטים מחיפוש הפריטים.<br />הם יסתדרו כאן ככרטיסים.",
    "board.outfit_total": "סה״כ ללוק",
    "board.no_budget_set": "ללא תקציב מוגדר",
    "board.of_budget": "מתוך {budget}",
    "board.budget_no_cap_html": "עדיין בלי תקרה — <button type=\"button\" class=\"text-link\" data-open-budget>הגדרת תקציב</button>.",
    "board.budget_over": "חריגה של {amount} — אפשר לבקש מהסטייליסט להחליף פריט.",
    "board.budget_remaining": "נשארו {amount} בתקציב — יש מקום לאקססורי.",
    "board.palette": "פלטה",
    "board.size_notes": "המלצות מידה",
    "board.empty_sizes": "הוסיפו פריטים כדי לראות התאמת מידות לפי הנתונים שלכם.",
    "board.also_consider": " · שקלו גם {alt}",
    "board.save_look": "שמור לוק",
    "board.clear": "ניקוי",
    "board.save": "שמור",
    "board.saved": "נשמר",
    "board.size_prefix": "מידה {size}",
    "board.size_empty": "מידה —",
    "board.no_size_data": "אין נתוני מידה לפריט זה",
    "board.size_price_store": "מחיר למידה {size} בחנות: {price}",
    "board.price_varies": "המחיר משתנה לפי מידה",
    "board.remove_from_board": "הסרה מהלוק",
    "board.edit_price_title": "עריכת מחיר אם הוא שונה בחנות",
    "board.edit_price_prompt": "המחיר שמופיע אצלך באפליקציית החנות ({currency}).\nהשאירו ריק כדי לחזור למחיר החי.",
    "board.invalid_price_toast": "יש להזין מחיר תקין.",
    "board.price_set_toast": "המחיר עודכן ל-{price} — הסכום הכולל עודכן.",
    "board.price_restored_toast": "המחיר החי שוחזר.",
    "board.save_piece_title": "שמירת הפריט",
    "board.board_full_toast": "אפשר לשים עד 8 פריטים בלוק — הסירו אחד קודם.",
    "board.added_toast": "נוסף ללוק.",
    "board.cleared_toast": "הלוח נוקה.",
    "board.untitled_look": "לוק ללא שם",
    "board.look_num": "לוק {num}",
    "board.piece_one": "פריט 1",
    "board.piece_many": "{count} פריטים",
    "board.removed_suffix": " · {count} הוסרו",
    "board.ai_look_badge": "תצוגת AI",
    "board.put_back_title": "החזרת {title} ללוח",
    "board.delete_look_title": "מחיקת לוק שמור",
    "board.save_empty_toast": "הוסיפו פריטים ללוח לפני ששומרים לוק.",
    "board.save_prompt": "תנו שם ללוק הזה — תוכלו לחזור אליו בכל רגע.",
    "board.look_updated_toast": "״{label}״ עודכן.",
    "board.look_saved_toast": "״{label}״ נשמר בלוקים שלך.",
    "board.look_loaded_toast": "חזרנו ל-״{label}״.",
    "board.your_saved_look": "הלוק השמור שלך",
    "board.this_look": "הלוק הזה",
    "board.delete_look_confirm": "למחוק את ״{label}״ מהלוקים השמורים? הלוח הנוכחי יישאר כפי שהוא.",
    "board.look_deleted_toast": "הלוק הוסר מהשמורים.",

    "mannequin.unlimited_owner": "תצוגות ללא הגבלה · בעלים",
    "mannequin.remaining_one": "נותרה {remaining} מתוך תצוגת בובה 1 להיום",
    "mannequin.remaining_many": "נותרו {remaining} מתוך {limit} תצוגות בובה להיום",
    "mannequin.status_busy": "מלבישים את הבובה — בדרך כלל 15–40 שניות.",
    "mannequin.status_global_limit": "מכסת תצוגות הבובה היומית באתר הגיעה למקסימום.",
    "mannequin.status_user_limit": "הגעת למכסה היומית של תצוגות הבובה.",
    "mannequin.status_error_owner": "היצירה נכשלה — נסו שוב או בדקו את הגדרות התמונה.",
    "mannequin.status_error_visitor": "היצירה נכשלה — נסו שוב בעוד רגע.",
    "mannequin.status_render": "תצוגת AI · {model} · {ago}",
    "mannequin.status_ready_one": "פריט 1 מוכן לתצוגת בובה.",
    "mannequin.status_ready_many": "{count} פריטים מוכנים לתצוגת בובה.",
    "mannequin.status_unavailable": "תצוגת בובה אינה זמינה כרגע.",
    "mannequin.status_off": "תצוגות בובה כבויות.",
    "mannequin.status_no_provider": "בחרו ספק תמונות בהגדרות כדי ליצור תצוגת בובה.",
    "mannequin.status_no_key": "הוסיפו מפתח תמונות בהגדרות כדי ליצור תצוגת בובה.",
    "mannequin.redressing": "מלבישים מחדש…",
    "mannequin.badge": "תצוגת AI",
    "mannequin.regenerate": "צור מחדש",
    "mannequin.download": "הורדה",
    "mannequin.limit_kicker": "מכסה יומית הושלמה",
    "mannequin.limit_global_title": "מכסת הסטודיו להיום ({count} ביום) מלאה.",
    "mannequin.limit_user_title_one": "ניצלת את תצוגת הבובה היומית שלך להיום.",
    "mannequin.limit_user_title_many": "ניצלת את {count} תצוגות הבובה היומיות שלך להיום.",
    "mannequin.join_waitlist": "הצטרפות לרשימת ההמתנה ל-Plus",
    "mannequin.back_to_cards": "חזרה לכרטיסים",
    "mannequin.error_kicker": "היצירה נכשלה",
    "mannequin.error_title": "תצוגת הבובה לא חזרה הפעם.",
    "mannequin.try_again": "נסה שוב",
    "mannequin.check_image_settings": "בדיקת הגדרות תמונה",
    "mannequin.kicker": "כל הלוק, יחד",
    "mannequin.inactive_title": "תצוגת הבובה אינה פעילה כרגע.",
    "mannequin.inactive_hint": "עברו חזרה לכרטיסים כדי לראות כל פריט, מחיר והמלצת מידה.",
    "mannequin.view_cards": "לכרטיסים",
    "mannequin.ready_title": "לוק אחד, תמונה אחת.",
    "mannequin.ready_hint_one": "מלביש בובת סטודיו בפריט 1 מהלוח שלך. התמונה נשמרת בזיכרון כל עוד הלוק לא השתנה.",
    "mannequin.ready_hint_many": "מלביש בובת סטודיו בכל {count} הפריטים מהלוח שלך. התמונה נשמרת בזיכרון כל עוד הלוק לא השתנה.",
    "mannequin.generate_btn": "צור תצוגת בובה",
    "mannequin.add_first_toast": "הוסיפו קודם פריט ללוח.",
    "mannequin.cached_toast": "נטענה תצוגת בובה שמורה.",
    "mannequin.ready_toast": "תצוגת הבובה מוכנה.",
    "mannequin.limit_fallback": "הגעת למכסה היומית של {count} תצוגות בובה חינמיות. אפשר לחזור מחר או להצטרף לרשימת ההמתנה ל-Plus (20 ביום).",
    "mannequin.refresh_failed_toast": "לא הצלחנו לרענן את תצוגת הבובה. הפרטים על הלוח.",
    "mannequin.render_failed_toast": "לא הצלחנו ליצור את תצוגת הבובה. הפרטים על הלוח.",
    "time.just_now": "ממש עכשיו",
    "time.min_ago": "לפני {n} דק׳",
    "time.h_ago": "לפני {n} שע׳",
    "time.d_ago": "לפני {n} ימים",

    "profile.eyebrow": "ההתאמה שלך",
    "profile.title": "מידות וגזרה",
    "profile.close_aria": "סגירה",
    "profile.units_aria": "יחידות מידה",
    "profile.unit_cm": "סנטימטרים",
    "profile.unit_in": "אינצ׳ים",
    "profile.gender": "מגדר / מחלקה",
    "profile.gender_neutral": "יוניסקס / הכל",
    "profile.gender_female": "נשים",
    "profile.gender_male": "גברים",
    "profile.age_range": "טווח גילאים",
    "profile.optional": "אופציונלי",
    "profile.not_specified": "לא צוין",
    "profile.fit_pref": "העדפת גזרה",
    "profile.fit_fitted": "צמוד לגוף",
    "profile.fit_regular": "רגיל (True to size)",
    "profile.fit_relaxed": "משוחרר",
    "profile.fit_oversized": "אוברסייז",
    "profile.style_vibe": "סגנון מועדף",
    "profile.pick_up_to_2": "אופציונלי · בחרו עד 2",
    "profile.preferred_stores": "חנויות מועדפות",
    "profile.stores_hint_all": "אופציונלי · כל החנויות",
    "profile.stores_hint_all_count": "אופציונלי · כל {count} החנויות",
    "profile.stores_hint_selected": "אופציונלי · נבחרו {count}",
    "profile.clear": "ניקוי",
    "profile.height": "גובה",
    "profile.bust": "חזה",
    "profile.waist": "מותן",
    "profile.hips": "ירכיים",
    "profile.inseam": "אורך רגל פנימי",
    "profile.shoulder": "רוחב כתפיים",
    "profile.underbust": "היקף תחתון",
    "profile.shoe_size": "מידת נעליים",
    "profile.love_label": "מה את/ה אוהב/ת",
    "profile.love_placeholder": "למשל: מינימליסטי עם פריט אחד בולט, צבעים שקטים, בדים נושמים.",
    "profile.avoid_label": "מה עדיף להימנע ממנו",
    "profile.avoid_placeholder": "למשל: צהוב, כתפיות דקות, פוליאסטר",
    "profile.reset_average": "איפוס לממוצע",
    "profile.save_fit": "שמירת מידות",
    "profile.saved_toast": "המידות נשמרו — ההמלצות עודכנו.",
    "profile.reset_toast": "אופס — לא לשכוח לשמור.",

    "vibe.Everyday": "יומיומי",
    "vibe.Smart": "אלגנטי",
    "vibe.Night out": "יציאה בערב",
    "vibe.Minimalist": "מינימליסטי",
    "vibe.Streetwear": "סטריט",

    "budget.eyebrow": "התקציב",
    "budget.title": "תקציב ללוק",
    "budget.spend_label": "סכום ללוק מלא",
    "budget.note": "המחירים מוצגים לפי המטבע שבחרת בהגדרות. השאירו ריק לקנייה ללא תקרת תקציב.",
    "budget.clear": "איפוס תקציב",
    "budget.save": "שמירת תקציב",
    "budget.set_toast": "התקציב הוגדר ל-{amount}.",
    "budget.cleared_toast": "התקציב אופס.",

    "settings.eyebrow_visitor": "העדפות",
    "settings.title_visitor": "חנויות ואזור",
    "settings.eyebrow_owner": "הגדרות בעלים",
    "settings.title_owner": "סטודיו וחנויות",
    "settings.tab_shops": "חנויות",
    "settings.tab_engine": "סטייליסט ובובה",
    "settings.tab_region": "אזור ושפה",
    "settings.region_label": "אזור, מטבע ושפה",
    "settings.country_label": "מדינת קנייה",
    "settings.currency_label": "מטבע תצוגה",
    "settings.language_label": "שפת ממשק",
    "settings.lang_he": "עברית",
    "settings.lang_en": "English (אנגלית)",
    "settings.region_note": "ברירת מחדל: ישראל · ₪. החלפת מדינה מחליפה את קטלוג החנויות המחוברות.",
    "settings.plan_label": "תוכנית ומכסה יומית",
    "settings.plan_owner": "בעלים · ללא הגבלה",
    "settings.plan_owner_quota": "תצוגות והודעות ללא הגבלה · סטודיו היום: {used}/{limit} בובות",
    "settings.plan_tier": "תוכנית {tier}",
    "settings.plan_quota": "נותרו היום {mRem}/{mLim} תצוגות בובה · {cRem}/{cLim} הודעות",
    "settings.plans_btn": "תוכניות",
    "settings.preferred_stores": "חנויות מועדפות",
    "settings.preferred_note_selected_one": "עדיפות ראשונה לחנות מועדפת אחת (עובר לשאר החנויות המקומיות אם אין התאמה).",
    "settings.preferred_note_selected_many": "עדיפות ראשונה ל-{count} חנויות מועדפות (עובר לשאר החנויות המקומיות אם אין התאמה).",
    "settings.preferred_note_all_one": "חיפוש בחנות אחת. בחרו מועדפות כדי לתת להן עדיפות.",
    "settings.preferred_note_all_many": "חיפוש בכל {count} החנויות. בחרו חנויות מועדפות כדי לתת להן עדיפות.",
    "settings.connected_shops": "חנויות מחוברות",
    "settings.vendor_domain_placeholder": "shop.example.com",
    "settings.vendor_name_placeholder": "שם חנות (אופציונלי)",
    "settings.add_btn": "הוספה",
    "settings.checking_btn": "בודק…",
    "settings.shopify_note": "ניתן להוסיף כל חנות Shopify עם קטלוג פתוח כדי לכלול אותה בחיפוש.",
    "settings.disconnect_title": "ניתוק חנות",
    "settings.owner_signin": "כניסת בעלים",
    "settings.owner_password_placeholder": "סיסמת בעלים",
    "settings.signin_btn": "כניסה",
    "settings.signing_in_btn": "מתחבר…",
    "settings.signed_in_owner": "מחובר כבעלים",
    "settings.signout_owner": "התנתקות (בעלים)",
    "settings.signing_out_btn": "מתנתק…",
    "settings.country_switched_toast": "החנויות הוחלפו ל{country} ({currency}).",
    "settings.currency_switched_toast": "המחירים מוצגים כעת ב-{currency}.",
    "settings.language_switched_toast": "השפה הוחלפה לעברית.",
    "settings.enter_domain_toast": "הזינו דומיין של חנות.",
    "settings.shop_connected_toast": "החנות חוברה בהצלחה.",
    "settings.shop_disconnected_toast": "החנות נותקה.",
    "settings.preferred_error_toast": "לא הצלחנו לעדכן את החנויות המועדפות.",
    "settings.reset_chat_confirm": "לנקות את כל השיחה?",
    "settings.chat_cleared_toast": "השיחה נוקתה.",
    "settings.signed_in_toast": "התחברת כבעלים.",
    "settings.signed_out_toast": "התנתקת.",
    "settings.enter_owner_pw": "הזינו סיסמת בעלים.",
    "settings.incorrect_pw": "סיסמה שגויה.",

    "plans.eyebrow": "תוכניות ומכסות יומיות",
    "plans.title_html": "סטיילינג <em>בקצב שלך.</em>",
    "plans.badge_current": "התוכנית שלך",
    "plans.badge_starter": "חינמית",
    "plans.badge_default": "ברירת מחדל לקונים",
    "plans.badge_coming_soon": "בקרוב",
    "plans.free_name": "Free",
    "plans.plus_name": "Plus",
    "plans.forever": "ללא עלות",
    "plans.per_month": "לחודש",
    "plans.mannequins_per_day": "תצוגות בובה ביום",
    "plans.messages_per_day": "הודעות סטייליסט ביום",
    "plans.free_feat_3": "חיפוש חי בחנויות ישראל וארה״ב עם התאמת מידות אישית",
    "plans.free_feat_4": "תצוגות בובה שמורות הן תמיד בחינם",
    "plans.plus_feat_3": "לוקים שמורים ללא הגבלה",
    "plans.plus_feat_4": "גישה מוקדמת כש-Ensemble Plus ייפתח",
    "plans.waitlist_label": "רשימת המתנה ל-Plus",
    "plans.waitlist_body": "רוצים יותר תצוגות בובה ושיחות סטיילינג ביום? השאירו מייל ונזמין אתכם ראשונים כש-Plus ייפתח.",
    "plans.waitlist_placeholder": "you@example.com",
    "plans.waitlist_btn": "הצטרפות לרשימת ההמתנה",
    "plans.waitlist_joining": "מצטרפים…",
    "plans.waitlist_already": "כבר נרשמת לרשימת ההמתנה ל-Plus — נשלח מייל ברגע שזה נפתח.",
    "plans.waitlist_joined": "נרשמת לרשימת ההמתנה ל-Plus — נשלח לך מייל ראשון כשייפתח.",
    "plans.waitlist_already_toast": "כבר ברשימת ההמתנה ל-Plus.",
    "plans.waitlist_joined_toast": "נוספת לרשימת ההמתנה ל-Plus.",
    "plans.waitlist_invalid": "יש להזין כתובת מייל תקינה.",
    "plans.waitlist_failed_toast": "לא הצלחנו להוסיף לרשימת ההמתנה.",
    "plans.usage_owner": "מחובר כבעלים (ללא הגבלה). תצוגות בובה באתר היום: {used} מתוך {limit}.",
    "plans.usage_shopper": "שימוש היום ב-Free: {mUsed} / {mLim} תצוגות בובה · {cUsed} / {cLim} הודעות סטייליסט. מתאפס מדי יום בחצות UTC.",
    "plans.usage_default": "תוכנית Free כוללת {mLim} תצוגות בובה ו-{cLim} הודעות סטייליסט ביום.",

    "ob.step_1_nav": "אזור ושפה",
    "ob.step_2_nav": "מידות מהירות",
    "ob.step_3_nav": "תקציב וסגנון",
    "ob.step_4_nav": "חנויות",
    "ob.skip_aria": "דילוג על ההיכרות",
    "ob.step1_eyebrow": "שלב 1 מתוך 4 · אזור ושפה",
    "ob.step1_title_html": "ברוכים הבאים <em>לחדר המדידה.</em>",
    "ob.step1_sub": "כמה בחירות קצרות כדי שהסטייליסט יביא את החנויות, המטבע והגזרות הנכונות — כ-25 שניות, פרטי לסשן שלך.",
    "ob.where_label": "מאיפה קונים?",
    "ob.language_label": "שפה",
    "ob.country_il_name": "ישראל",
    "ob.country_il_sub": "₪ · חנויות ישראליות ומקומיות",
    "ob.country_us_name": "ארצות הברית",
    "ob.country_us_sub": "$ · חנויות בארה״ב",
    "ob.shopping_for": "מחפשים בגדים ל...",
    "ob.gender_female": "נשים",
    "ob.gender_male": "גברים",
    "ob.gender_neutral": "יוניסקס",
    "ob.age_range": "טווח גילאים",
    "ob.step2_eyebrow": "שלב 2 מתוך 4 · מידות מהירות",
    "ob.step2_title_html": "נכוון את <em>הגזרה שלך.</em>",
    "ob.step2_sub": "הכול כאן אופציונלי — מלאו מה שאתם יודעים ודלגו על השאר.",
    "ob.fit_label": "העדפת גזרה",
    "ob.fit_fitted": "צמוד",
    "ob.fit_regular": "רגיל",
    "ob.fit_relaxed": "משוחרר",
    "ob.shoe_size": "מידת נעליים",
    "ob.measurements": "מידות גוף",
    "ob.in_unit": "ב{unit}",
    "ob.step3_eyebrow": "שלב 3 מתוך 4 · תקציב וסגנון",
    "ob.step3_title_html": "נקבע <em>סגנון ותקציב.</em>",
    "ob.step3_sub": "הסטייליסט ירכיב לוקים שלמים מתחת לתקרה הזו ויתאים לווייב שלך.",
    "ob.budget_label": "תקציב ללוק",
    "ob.vibe_label": "סגנון אישי",
    "ob.pick_1_2": "אופציונלי · בחרו 1–2",
    "ob.step4_eyebrow": "שלב 4 מתוך 4 · חנויות מועדפות",
    "ob.step4_title_html": "בחרו <em>חנויות מועדפות.</em>",
    "ob.stores_sub_count": "בחרו את החנויות שאתם הכי אוהבים — או דלגו לחיפוש בכל {count} החנויות.",
    "ob.stores_sub_generic": "בחרו את החנויות שאתם הכי אוהבים — או דלגו לחיפוש בכל החנויות המקומיות.",
    "ob.stores_label": "חנויות מועדפות",
    "ob.stores_selected": "נבחרו {count}",
    "ob.stores_all_count": "כל {count} החנויות",
    "ob.stores_all": "כל החנויות",
    "ob.stores_note": "הסטייליסט והחיפוש יתנו להן עדיפות ראשונה, ויעברו לחנויות מקומיות אחרות אם לא תימצא התאמה.",
    "ob.back": "חזרה →",
    "ob.skip": "דילוג לעכשיו",
    "ob.next": "המשך ←",
    "ob.finish": "בואו נתחיל לעצב",
    "ob.saving": "שומר העדפות…",
    "ob.ready_toast": "פרופיל הסטיילינג שלך מוכן.",
    "ob.save_error_toast": "לא הצלחנו לשמור את ההעדפות.",

    "loader.opening": "פותחים את חדר המדידה…",
    "loader.failed": "לא הצלחנו לפתוח את חדר המדידה.",
    "loader.server_error": "לא ניתן להגיע לשרת.",

    "country.IL": "ישראל",
    "country.US": "ארצות הברית",

    "category.dress": "שמלה",
    "category.top": "חולצה",
    "category.bottom": "תחתון",
    "category.outerwear": "עליונית",
    "category.shoes": "נעליים",
    "category.bag": "תיק",
    "category.accessory": "אקססורי",
  },
};

export function normalizeLang(value) {
  const code = String(value || "").trim().toLowerCase();
  return code === "he" ? "he" : code === "en" ? "en" : "";
}

export function readStoredLanguage() {
  try {
    return normalizeLang(localStorage.getItem(LANG_STORAGE_KEY));
  } catch {
    return "";
  }
}

export function persistLanguageLocal(lang) {
  const code = normalizeLang(lang);
  if (!code) return;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, code);
  } catch {
    /* private mode */
  }
}

export function getLanguage() {
  const fromProfile = normalizeLang(state.profile?.language);
  if (fromProfile) return fromProfile;
  const stored = readStoredLanguage();
  if (stored) return stored;
  return "en";
}

export function isHebrew(lang = null) {
  return (normalizeLang(lang) || getLanguage()) === "he";
}

export function t(key, vars = {}, lang = null) {
  const active = normalizeLang(lang) || getLanguage();
  const dict = TRANSLATIONS[active] || TRANSLATIONS.en;
  let template = Object.prototype.hasOwnProperty.call(dict, key)
    ? dict[key]
    : Object.prototype.hasOwnProperty.call(TRANSLATIONS.en, key)
      ? TRANSLATIONS.en[key]
      : key;
  if (vars && typeof vars === "object") {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v ?? ""));
    }
  }
  return template;
}

export function tCountry(code, lang = null) {
  const upper = String(code || "IL").toUpperCase();
  return t(`country.${upper}`, {}, lang) || (upper === "US" ? "United States" : "Israel");
}

export function tCategory(category, lang = null) {
  const clean = String(category || "").trim().toLowerCase();
  if (!clean || clean === "other") return "";
  const key = `category.${clean}`;
  const active = normalizeLang(lang) || getLanguage();
  if (Object.prototype.hasOwnProperty.call(TRANSLATIONS[active] || {}, key)) {
    return t(key, {}, active);
  }
  return clean;
}

export function tUnit(unit, lang = null) {
  const active = normalizeLang(lang) || getLanguage();
  if (active === "he") {
    if (unit === "cm") return "ס״מ";
    if (unit === "in") return "אינץ׳";
  }
  return unit;
}

export function applyDocumentLanguage(lang = null) {
  const active = normalizeLang(lang) || getLanguage();
  const rtl = active === "he";
  if (typeof document === "undefined") return active;

  if (document.documentElement) {
    document.documentElement.lang = active;
    document.documentElement.dir = rtl ? "rtl" : "ltr";
  }
  document.title = t("meta.title", {}, active);

  document.querySelectorAll?.("[data-i18n]").forEach((node) => {
    const key = node.dataset.i18n;
    if (key) node.textContent = t(key, {}, active);
  });
  document.querySelectorAll?.("[data-i18n-html]").forEach((node) => {
    const key = node.dataset.i18nHtml;
    if (key) node.innerHTML = t(key, {}, active);
  });
  document.querySelectorAll?.("[data-i18n-placeholder]").forEach((node) => {
    const key = node.dataset.i18nPlaceholder;
    if (key) node.placeholder = t(key, {}, active);
  });
  document.querySelectorAll?.("[data-i18n-aria]").forEach((node) => {
    const key = node.dataset.i18nAria;
    if (key) node.setAttribute("aria-label", t(key, {}, active));
  });
  document.querySelectorAll?.("[data-i18n-title]").forEach((node) => {
    const key = node.dataset.i18nTitle;
    if (key) node.title = t(key, {}, active);
  });

  const headerBtn = document.getElementById("btn-lang-toggle");
  if (headerBtn) {
    headerBtn.setAttribute("aria-pressed", rtl ? "true" : "false");
    headerBtn.setAttribute("aria-label", t("header.lang_toggle_aria", {}, active));
    headerBtn.title = t("header.lang_toggle_title", {}, active);
    headerBtn.querySelectorAll?.("[data-lang-opt]").forEach((span) => {
      span.classList.toggle("is-active", span.dataset.langOpt === active);
    });
  }

  const settingsSelect = document.getElementById("language-switch");
  if (settingsSelect && settingsSelect.value !== active) {
    settingsSelect.value = active;
  }

  document.querySelectorAll?.("[data-ob-lang]").forEach((btn) => {
    const isSelected = btn.dataset.obLang === active;
    btn.classList.toggle("is-active", isSelected);
    btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
  });

  return active;
}

export function initEarlyLanguage() {
  const stored = readStoredLanguage();
  if (stored) {
    applyDocumentLanguage(stored);
  }
}

let switchingLang = false;

export async function switchLanguage(nextLang, { persist = true, notify = true } = {}) {
  const code = normalizeLang(nextLang);
  if (!code) return;
  const current = getLanguage();
  persistLanguageLocal(code);
  if (state.profile) {
    state.profile = { ...state.profile, language: code };
  }
  applyDocumentLanguage(code);
  emit();

  if (!persist || switchingLang) {
    if (notify && code !== current) toast(t("settings.language_switched_toast", {}, code));
    return;
  }

  switchingLang = true;
  beginProfileEdit();
  try {
    const result = await api.saveProfile({ language: code });
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      ...(result.vendors ? { vendors: result.vendors } : {}),
    });
    applyDocumentLanguage(result.profile?.language || code);
    if (notify && code !== current) {
      toast(t("settings.language_switched_toast", {}, code));
    }
  } catch (error) {
    toast(error.message, true);
  } finally {
    endProfileEdit();
    switchingLang = false;
  }
}
