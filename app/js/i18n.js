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
    "nav.saved": "Wishlist",
    "nav.look": "Look",
    "nav.views_aria": "Views",
    "nav.mobile_aria": "Mobile navigation",
    "header.budget_label": "Budget",
    "header.budget_title": "Set your per-outfit budget",
    "header.fit_sizes": "Fit & Sizes",
    "header.fit_sizes_title": "Measurements, fit & style notes",
    "header.settings_title": "Settings",
    "header.upgrade_pro": "Upgrade to Pro",
    "header.pro_title": "Upgrade to Ensemble Pro",
    "header.pro_early_access": "Pro · Early Access",
    "header.pro_active_title": "Ensemble Pro (Early Access) is active",
    "header.lang_toggle_title": "Switch language (עברית / English)",
    "header.lang_toggle_aria": "Switch language to Hebrew",

    "chat.eyebrow": "At your service",
    "chat.headline_html": "“Tell me where you're going.<br /><em>I'll dress you for it.</em>”",
    "chat.intro_body": "Real pieces from live Israeli & global shops, sized to your measurements and styled to your budget.",
    "chat.model_banner_title": "Connect a model to start styling.",
    "chat.model_banner_body": "Add an API key or connect the stylist agent in Settings.",
    "chat.model_banner_btn": "Add key",
    "chat.placeholder": "Ask for a look, a colour, a second opinion…",
    "chat.send_aria": "Send message",
    "chat.hint_suffix": "· Enter to send · Shift + Enter for a new line",
    "chat.clear_link": "Clear chat",
    "chat.you": "You",
    "chat.stylist_label": "Stylist",
    "chat.daily_limit_label": "Daily limit",
    "chat.open_settings": "Open settings",
    "chat.retry": "Retry",
    "chat.see_pro": "Upgrade to Pro",
    "chat.p2b_owner_setup": "Finish the stylist agent setup in Settings: add the bot ID and publish the tools.",
    "chat.p2b_visitor_wait": "The stylist is getting ready — please check back in a moment.",
    "chat.p2b_error": "Could not connect to the stylist right now. Try again in a moment.",
    "chat.p2b_owner_toast": "Finish the stylist agent setup in Settings first.",
    "chat.p2b_visitor_toast": "The stylist isn't ready yet — please try again shortly.",
    "chat.p2b_connecting": "Connecting to the stylist — one moment…",
    "chat.p2b_reconnecting": "Reconnecting to the stylist…",
    "chat.p2b_setup_needed": "Stylist · setup needed",
    "chat.p2b_reset_toast": "Started a new conversation.",
    "chat.limit_fallback": "You've reached today's stylist message limit. Upgrade to Ensemble Pro for more daily messages, or come back tomorrow.",
    "chat.typing_0": "reading the room",
    "chat.typing_1": "pulling pieces",
    "chat.typing_2": "balancing textures",
    "chat.typing_3": "checking the budget",
    "chat.typing_4": "laying out the look",
    "chat.typing_p2b_0": "connecting to stylist",
    "chat.typing_p2b_1": "opening your private chat",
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
    "wardrobe.empty_title": "Nothing searched yet",
    "wardrobe.empty_body": "Search connected shops above or paste any product URL.",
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
    "saved.title": "Wishlist",
    "saved.count_one": "1 piece",
    "saved.count_many": "{count} pieces",
    "saved.empty_title": "Nothing saved yet.",
    "saved.empty_body": "Save pieces from your look or the Wardrobe and they'll collect here with a running total.",
    "saved.total_label": "Total to buy",
    "saved.clear_btn": "Clear saved pieces",
    "saved.visitor_hint": "Saved in this browser",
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
    "mannequin.upgrade_pro": "Upgrade to Pro",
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
    "mannequin.limit_fallback": "You've reached today's {count} free mannequin previews. Upgrade to Ensemble Pro for 10/day, or come back tomorrow.",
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
    "profile.reset_average": "Fill average sizes",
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
    "budget.spend_label": "Amount",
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
    "settings.plan_pro_early": "Ensemble Pro · Early Access",
    "settings.plan_quota": "{mRem}/{mLim} mannequin previews · {cRem}/{cLim} messages left today",
    "settings.plans_btn": "Ensemble Pro",
    "settings.preferred_stores": "Preferred stores",
    "settings.preferred_note_selected_one": "Prioritizing 1 preferred store first (falls back to other local shops if nothing matches).",
    "settings.preferred_note_selected_many": "Prioritizing {count} preferred stores first (falls back to other local shops if nothing matches).",
    "settings.preferred_note_all_one": "Searching 1 store. Pick favorites to prioritize them first.",
    "settings.preferred_note_all_many": "Searching all {count} stores. Pick favorites to prioritize them first.",
    "settings.connected_shops": "Connected shops",
    "settings.add_custom_store": "Add custom Shopify store",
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

    "plans.eyebrow": "Ensemble Pro",
    "plans.title_html": "Style at your <em>pace.</em>",
    "plans.badge_current": "Current plan",
    "plans.badge_starter": "Starter",
    "plans.badge_default": "Shopper default",
    "plans.badge_recommended": "Recommended",
    "plans.badge_active_early": "Early Access · Active",
    "plans.free_name": "Free",
    "plans.pro_name": "Ensemble Pro",
    "plans.forever": "forever",
    "plans.per_month": "/ month",
    "plans.mannequins_per_day": "mannequin previews / day",
    "plans.messages_per_day": "stylist messages / day",
    "plans.free_feat_3": "Live local & US store search with personal sizing",
    "plans.free_feat_4": "Cached mannequin looks are always free",
    "plans.pro_feat_3": "Unlimited saved looks",
    "plans.pro_feat_4": "All local & US stores with personal sizing",
    "plans.upgrade_cta": "Upgrade to Pro — {price}/mo",
    "plans.early_badge": "Early access",
    "plans.early_title": "Good news — Pro is free during early access!",
    "plans.early_body": "Payments aren't turned on yet, so you can unlock Ensemble Pro right now for {zero} — no credit card needed. Leave your email to be notified before paid plans begin.",
    "plans.early_email_aria": "Email address to be notified before paid plans begin",
    "plans.waitlist_placeholder": "you@example.com",
    "plans.unlock_free_btn": "Unlock Pro free",
    "plans.unlocking_btn": "Unlocking…",
    "plans.continue_without_email": "Continue without email",
    "plans.back_to_plans": "← Back to plans",
    "plans.active_title": "Ensemble Pro (Early Access) is active — {mannequins} mannequins & {messages} messages/day!",
    "plans.active_sub_email": "We'll notify you before paid plans begin. Today: {mUsed} / {mLim} mannequin previews · {cUsed} / {cLim} stylist messages used.",
    "plans.active_sub": "Today on Pro (Early Access): {mUsed} / {mLim} mannequin previews · {cUsed} / {cLim} stylist messages used. Resets daily.",
    "plans.start_styling": "Start styling",
    "plans.unlocked_toast": "Ensemble Pro (Early Access) is now active!",
    "plans.unlock_failed_toast": "Could not activate Ensemble Pro right now.",
    "plans.waitlist_invalid": "Enter a valid email address.",
    "plans.usage_owner": "Signed in as owner (unlimited). Site-wide mannequins today: {used} of {limit}.",
    "plans.usage_shopper": "Today on Free: {mUsed} / {mLim} mannequin previews used · {cUsed} / {cLim} stylist messages used. Resets daily.",
    "plans.usage_pro": "Today on Ensemble Pro (Early Access): {mUsed} / {mLim} mannequin previews used · {cUsed} / {cLim} stylist messages used. Resets daily.",
    "plans.usage_default": "Free includes {mLim} mannequin previews and {cLim} stylist messages per day.",

    "ob.step_1_nav": "Where & who",
    "ob.step_2_nav": "Quick fit",
    "ob.step_3_nav": "Budget & vibe",
    "ob.step_4_nav": "Stores",
    "ob.skip_aria": "Skip onboarding",
    "ob.step1_eyebrow": "Step 1 of 4",
    "ob.step1_title_html": "Welcome to the <em>fitting room.</em>",
    "ob.step1_sub": "A few quick picks so your stylist pulls the right shops, currency and cuts — ~25 seconds, no sign-up needed.",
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
    "ob.step2_eyebrow": "Step 2 of 4",
    "ob.step2_title_html": "Dial in <em>your fit.</em>",
    "ob.step2_sub": "Everything here is optional — fill in what you know, skip what you don't.",
    "ob.fit_label": "Fit preference",
    "ob.fit_fitted": "Fitted",
    "ob.fit_regular": "Regular",
    "ob.fit_relaxed": "Relaxed",
    "ob.shoe_size": "Shoe size",
    "ob.measurements": "Measurements",
    "ob.in_unit": "in {unit}",
    "ob.step3_eyebrow": "Step 3 of 4",
    "ob.step3_title_html": "Set the <em>tone &amp; spend.</em>",
    "ob.step3_sub": "Your stylist will build complete looks under this cap and match your aesthetic.",
    "ob.budget_label": "Per-outfit budget",
    "ob.vibe_label": "Style vibe",
    "ob.pick_1_2": "optional · pick 1–2",
    "ob.step4_eyebrow": "Step 4 of 4",
    "ob.step4_title_html": "Pick your <em>favorite stores.</em>",
    "ob.stores_label": "Favorite stores",
    "ob.stores_selected": "{count} selected",
    "ob.stores_all_count": "All {count} stores",
    "ob.stores_all": "All stores",
    "ob.stores_note": "Select favorites below, or leave blank to shop all {count} stores.",
    "ob.stores_note_generic": "Select favorites below, or leave blank to shop all local stores.",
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
    "meta.title": "Ensemble — סטייליסטית AI אישית",
    "brand.subtitle": "סטייליסטית AI · חדר מדידה פרטי",
    "nav.stylist": "סטיילינג",
    "nav.wardrobe": "קטלוג",
    "nav.saved": "רשימת משאלות",
    "nav.look": "הלוק",
    "nav.views_aria": "תצוגות",
    "nav.mobile_aria": "ניווט מובייל",
    "header.budget_label": "תקציב",
    "header.budget_title": "הגדרת תקציב ללוק",
    "header.fit_sizes": "מידות וגזרה",
    "header.fit_sizes_title": "מידות, גזרה והעדפות סגנון",
    "header.settings_title": "הגדרות",
    "header.upgrade_pro": "שדרוג ל-Pro",
    "header.pro_title": "שדרוג ל-Ensemble Pro",
    "header.pro_early_access": "Pro · גישה מוקדמת",
    "header.pro_active_title": "Ensemble Pro (גישה מוקדמת) פעיל",
    "header.lang_toggle_title": "החלפת שפה (עברית / English)",
    "header.lang_toggle_aria": "Switch language to English",

    "chat.eyebrow": "כאן בשבילך",
    "chat.headline_html": "״לאן יוצאים הפעם?<br /><em>נבנה לך את הלוק המדויק.</em>״",
    "chat.intro_body": "פריטים אמיתיים מהחנויות בארץ ובחו״ל — מותאמים למידות, לסגנון ולתקציב שלך.",
    "chat.model_banner_title": "חברו מודל כדי להתחיל לעצב לוקים.",
    "chat.model_banner_body": "הוסיפו מפתח API או השלימו את חיבור הסטייליסטית בהגדרות.",
    "chat.model_banner_btn": "הוספת מפתח",
    "chat.placeholder": "איזה לוק בא לך היום? אירוע, צבע או שאלה לסטיילינג…",
    "chat.send_aria": "שליחת הודעה",
    "chat.hint_suffix": "· Enter לשליחה · Shift + Enter לשורה חדשה",
    "chat.clear_link": "ניקוי שיחה",
    "chat.you": "אני",
    "chat.stylist_label": "סטיילינג",
    "chat.daily_limit_label": "מכסה יומית",
    "chat.open_settings": "להגדרות",
    "chat.retry": "לנסות שוב",
    "chat.see_pro": "שדרוג ל-Pro",
    "chat.p2b_owner_setup": "יש להשלים את חיבור הסטייליסטית בהגדרות: להוסיף Bot ID ולפרסם כלים.",
    "chat.p2b_visitor_wait": "חדר המדידה מתארגן — נסו שוב בעוד רגע.",
    "chat.p2b_error": "לא הצלחנו להתחבר כרגע. שווה לנסות שוב בעוד רגע.",
    "chat.p2b_owner_toast": "יש להשלים קודם את חיבור הסטייליסטית בהגדרות.",
    "chat.p2b_visitor_toast": "עדיין לא מוכן — נסו שוב בעוד רגע.",
    "chat.p2b_connecting": "מתחברים לחדר המדידה — רגע אחד…",
    "chat.p2b_reconnecting": "מתחברים מחדש…",
    "chat.p2b_setup_needed": "סטיילינג · נדרשת הגדרה",
    "chat.p2b_reset_toast": "פתחנו שיחה חדשה.",
    "chat.limit_fallback": "ניצלת את מכסת ההודעות היומית. אפשר לשדרג ל-Ensemble Pro לעוד הודעות ביום, או לחזור מחר.",
    "chat.typing_0": "קולטים את הווייב…",
    "chat.typing_1": "סורקים את החנויות…",
    "chat.typing_2": "משלבים בדים וגזרות…",
    "chat.typing_3": "בודקים שהכול בתקציב…",
    "chat.typing_4": "מרכיבים את הלוק…",
    "chat.typing_p2b_0": "מתחבר לסטייליסטית...",
    "chat.typing_p2b_1": "פותחים שיחה פרטית…",
    "chat.action_searched": "חיפוש: ״{query}״",
    "chat.action_added_one": "פריט 1 נוסף",
    "chat.action_added_many": "{count} פריטים נוספו",
    "chat.action_outfit": "הלוק עודכן",
    "chat.action_profile": "ההעדפות עודכנו",

    "wardrobe.eyebrow": "קטלוג אונליין",
    "wardrobe.title": "חיפוש פריטים",
    "wardrobe.search_placeholder": "חפשו פריט בחנויות או הדביקו קישור למוצר…",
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
    "wardrobe.empty_title": "עדיין לא חיפשת",
    "wardrobe.empty_body": "חפשו בחנויות למעלה או הדביקו קישור למוצר.",
    "wardrobe.searching": "סורקים את החנויות…",
    "wardrobe.no_results": "לא מצאנו תוצאות מתאימות הפעם. נסו חיפוש כללי יותר או הדביקו קישור למוצר.",
    "wardrobe.results_fallback_one": "לא נמצאו התאמות בחנויות המועדפות — הנה פריט 1 מ-{shops} חנויות מקומיות אחרות · מחירים עדכניים",
    "wardrobe.results_fallback_many": "לא נמצאו התאמות בחנויות המועדפות — הנה {count} פריטים מ-{shops} חנויות מקומיות אחרות · מחירים עדכניים",
    "wardrobe.results_preferred_one": "פריט 1 מהחנויות המועדפות שלך ({shops} חנויות) · מחירים עדכניים",
    "wardrobe.results_preferred_many": "{count} פריטים מהחנויות המועדפות שלך ({shops} חנויות) · מחירים עדכניים",
    "wardrobe.results_all": "{count} פריטים מ-{shops} חנויות · מחירים עדכניים",
    "wardrobe.add_to_look": "הוספה ללוק",
    "wardrobe.already_on_board": "כבר בלוק",
    "wardrobe.already_on_board_toast": "הפריט הזה כבר בלוק.",
    "wardrobe.added_to_look_toast": "{title} נוסף ללוק.",
    "wardrobe.added_to_wardrobe_toast": "הפריט נוסף לארון.",
    "wardrobe.imported_toast": "{title} יובא ומופיע עכשיו בלוק.",
    "wardrobe.type_keyword_toast": "הקלידו מילת חיפוש או הדביקו קישור למוצר.",
    "wardrobe.paste_link_toast": "הדביקו קישור למוצר קודם.",
    "wardrobe.save_to_buy_title": "שמירה לרשימת הקניות",
    "wardrobe.remove_saved_title": "הסרה מהשמורים",
    "wardrobe.from": "מ-",

    "saved.eyebrow": "רשימת הקניות",
    "saved.title": "רשימת משאלות",
    "saved.count_one": "פריט 1",
    "saved.count_many": "{count} פריטים",
    "saved.empty_title": "עדיין לא שמרת כלום.",
    "saved.empty_body": "שמרו פריטים שאהבתם מהלוק או מהקטלוג — הם יחכו כאן עם סיכום מחיר מסודר.",
    "saved.total_label": "סה״כ לקנייה",
    "saved.clear_btn": "ניקוי רשימה",
    "saved.visitor_hint": "נשמר אצלך בדפדפן",
    "saved.on_look": "בלוק",
    "saved.add_look": "+ ללוק",
    "saved.already_on_look_title": "כבר בלוק",
    "saved.already_on_look_toast": "הפריט הזה כבר בלוק.",
    "saved.add_look_title": "הוספה ללוק להשוואה",
    "saved.removed_toast": "הוסר מהשמורים.",
    "saved.cleared_toast": "רשימת השמורים נוקתה.",
    "saved.saved_toast": "נשמר לרשימת הקניות.",
    "saved.set_price_title": "עדכון המחיר שמופיע ב-{store}",
    "saved.store_fallback": "החנות",

    "buy.shop": "לחנות",
    "buy.cart": "לעגלה",
    "buy.add_to_cart": "הוספה לעגלה",
    "buy.add_size_cart_title": "הוספת מידה {size} לעגלת החנות",
    "buy.add_cart_title": "הוספה לעגלת החנות",
    "buy.add_size_board_cart_title": "הוספת מידה {size} לעגלה",
    "buy.shop_aria": "צפייה ב-{title}",

    "board.eyebrow": "הלוק שלך",
    "board.default_empty_title": "הלוק הבא שלך",
    "board.default_active_title": "הלוק הנוכחי",
    "board.view_aria": "תצוגת לוח",
    "board.view_cards": "כרטיסים",
    "board.view_mannequin": "על בובה",
    "board.colour_story": "פלטת צבעים",
    "board.saved_looks": "לוקים שמורים",
    "board.saved_looks_hint": "לחיצה תטען את הלוק",
    "board.empty_title": "הלוח שלך פנוי.",
    "board.empty_body_html": "בקשו לוק בצ׳אט או הוסיפו פריטים מהקטלוג.<br />הכול יסתדר כאן ככרטיסי סטיילינג.",
    "board.outfit_total": "סה״כ ללוק",
    "board.no_budget_set": "בלי תקציב מוגדר",
    "board.of_budget": "מתוך {budget}",
    "board.budget_no_cap_html": "בלי תקרת תקציב — <button type=\"button\" class=\"text-link\" data-open-budget>הגדרת תקציב</button>.",
    "board.budget_over": "חריגה של {amount} — אפשר לבקש להחליף פריט.",
    "board.budget_remaining": "נשארו {amount} בתקציב — בול מקום לאקססורי.",
    "board.palette": "פלטה",
    "board.size_notes": "התאמת מידות",
    "board.empty_sizes": "הוסיפו פריטים כדי לקבל המלצת מידה לפי הנתונים שלכם.",
    "board.also_consider": " · שווה לבדוק גם {alt}",
    "board.save_look": "שמירת לוק",
    "board.clear": "ניקוי",
    "board.save": "שמירה",
    "board.saved": "שמור",
    "board.size_prefix": "מידה {size}",
    "board.size_empty": "מידה —",
    "board.no_size_data": "אין נתוני מידה לפריט הזה",
    "board.size_price_store": "מחיר למידה {size} בחנות: {price}",
    "board.price_varies": "המחיר משתנה לפי מידה",
    "board.remove_from_board": "הסרה מהלוק",
    "board.edit_price_title": "עריכת מחיר אם הוא שונה בחנות",
    "board.edit_price_prompt": "המחיר שמופיע אצלך בחנות ({currency}).\nהשאירו ריק כדי לחזור למחיר העדכני.",
    "board.invalid_price_toast": "יש להזין מחיר תקין.",
    "board.price_set_toast": "המחיר עודכן ל-{price} — הסכום הכולל עודכן.",
    "board.price_restored_toast": "חזרנו למחיר העדכני.",
    "board.save_piece_title": "שמירת הפריט",
    "board.board_full_toast": "אפשר לשים עד 8 פריטים בלוק — הסירו אחד כדי לפנות מקום.",
    "board.added_toast": "נוסף ללוק.",
    "board.cleared_toast": "הלוח נוקה.",
    "board.untitled_look": "לוק ללא שם",
    "board.look_num": "לוק {num}",
    "board.piece_one": "פריט 1",
    "board.piece_many": "{count} פריטים",
    "board.removed_suffix": " · {count} הוסרו",
    "board.ai_look_badge": "הדמיית AI",
    "board.put_back_title": "החזרת {title} ללוח",
    "board.delete_look_title": "מחיקת לוק שמור",
    "board.save_empty_toast": "הוסיפו פריטים ללוח לפני ששומרים לוק.",
    "board.save_prompt": "איך נקרא ללוק הזה? תוכלו לחזור אליו בכל רגע.",
    "board.look_updated_toast": "״{label}״ עודכן.",
    "board.look_saved_toast": "״{label}״ נשמר בלוקים שלך.",
    "board.look_loaded_toast": "חזרנו ל-״{label}״.",
    "board.your_saved_look": "הלוק השמור שלך",
    "board.this_look": "הלוק הזה",
    "board.delete_look_confirm": "למחוק את ״{label}״ מהלוקים השמורים? הלוח הנוכחי יישאר כפי שהוא.",
    "board.look_deleted_toast": "הלוק הוסר מהשמורים.",

    "mannequin.unlimited_owner": "הדמיות ללא הגבלה · בעלים",
    "mannequin.remaining_one": "נותרה {remaining} מתוך הדמיה 1 להיום",
    "mannequin.remaining_many": "נותרו {remaining} מתוך {limit} הדמיות להיום",
    "mannequin.status_busy": "מלבישים את הבובה — לוקח בערך 15–40 שניות.",
    "mannequin.status_global_limit": "המכסה היומית של הסטודיו התמלאה להיום.",
    "mannequin.status_user_limit": "ניצלת את מכסת ההדמיות היומית.",
    "mannequin.status_error_owner": "היצירה נכשלה — נסו שוב או בדקו את הגדרות התמונה.",
    "mannequin.status_error_visitor": "משהו השתבש ביצירת התמונה — נסו שוב בעוד רגע.",
    "mannequin.status_render": "הדמיית AI · {model} · {ago}",
    "mannequin.status_ready_one": "פריט 1 מוכן להדמיה.",
    "mannequin.status_ready_many": "{count} פריטים מוכנים להדמיה.",
    "mannequin.status_unavailable": "הדמיית הלוק לא זמינה כרגע.",
    "mannequin.status_off": "הדמיות הלוק כבויות.",
    "mannequin.status_no_provider": "בחרו ספק תמונות בהגדרות כדי ליצור הדמיית לוק.",
    "mannequin.status_no_key": "הוסיפו מפתח תמונות בהגדרות כדי ליצור הדמיית לוק.",
    "mannequin.redressing": "מלבישים מחדש…",
    "mannequin.badge": "הדמיית AI",
    "mannequin.regenerate": "יצירה מחדש",
    "mannequin.download": "הורדה",
    "mannequin.limit_kicker": "מכסה יומית",
    "mannequin.limit_global_title": "מכסת הסטודיו להיום ({count} ביום) מלאה.",
    "mannequin.limit_user_title_one": "ניצלת את הדמיית הלוק היומית שלך להיום.",
    "mannequin.limit_user_title_many": "ניצלת את כל {count} הדמיות הלוק שלך להיום.",
    "mannequin.upgrade_pro": "שדרוג ל-Pro",
    "mannequin.back_to_cards": "חזרה לכרטיסים",
    "mannequin.error_kicker": "שגיאה ביצירה",
    "mannequin.error_title": "לא הצלחנו להפיק את התמונה הפעם.",
    "mannequin.try_again": "לנסות שוב",
    "mannequin.check_image_settings": "בדיקת הגדרות תמונה",
    "mannequin.kicker": "כל הלוק בתמונה אחת",
    "mannequin.inactive_title": "הדמיית הלוק לא פעילה כרגע.",
    "mannequin.inactive_hint": "עברו לכרטיסים כדי לראות כל פריט, מחיר והמלצת מידה.",
    "mannequin.view_cards": "לכרטיסים",
    "mannequin.ready_title": "לוק אחד, צילום סטודיו אחד.",
    "mannequin.ready_hint_one": "מלביש בובת סטודיו בפריט 1 מהלוח שלך. התמונה נשמרת כל עוד הלוק לא משתנה.",
    "mannequin.ready_hint_many": "מלביש בובת סטודיו בכל {count} הפריטים מהלוח שלך. התמונה נשמרת כל עוד הלוק לא משתנה.",
    "mannequin.generate_btn": "הדמיית הלוק",
    "mannequin.add_first_toast": "הוסיפו קודם פריט ללוח.",
    "mannequin.cached_toast": "נטענה ההדמיה השמורה.",
    "mannequin.ready_toast": "ההדמיה מוכנה.",
    "mannequin.limit_fallback": "ניצלת את {count} הדמיות הלוק החינמיות להיום. אפשר לשדרג ל-Ensemble Pro ל-10 הדמיות ביום, או לחזור מחר.",
    "mannequin.refresh_failed_toast": "לא הצלחנו לרענן את ההדמיה. הפרטים מופיעים על הלוח.",
    "mannequin.render_failed_toast": "לא הצלחנו ליצור את ההדמיה. הפרטים מופיעים על הלוח.",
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
    "profile.gender": "מחלקה",
    "profile.gender_neutral": "יוניסקס / הכול",
    "profile.gender_female": "נשים",
    "profile.gender_male": "גברים",
    "profile.age_range": "טווח גילאים",
    "profile.optional": "אופציונלי",
    "profile.not_specified": "לא צוין",
    "profile.fit_pref": "גזרה מועדפת",
    "profile.fit_fitted": "צמודה",
    "profile.fit_regular": "קלאסית (True to size)",
    "profile.fit_relaxed": "משוחררת",
    "profile.fit_oversized": "אוברסייז",
    "profile.style_vibe": "הסגנון שלך",
    "profile.pick_up_to_2": "אופציונלי · עד 2 בחירות",
    "profile.clear": "ניקוי",
    "profile.height": "גובה",
    "profile.bust": "חזה",
    "profile.waist": "מותן",
    "profile.hips": "ירכיים",
    "profile.inseam": "אורך רגל פנימי",
    "profile.shoulder": "רוחב כתפיים",
    "profile.underbust": "היקף תחתון",
    "profile.shoe_size": "מידת נעליים",
    "profile.love_label": "מה בא לך לראות יותר",
    "profile.love_placeholder": "למשל: נקי ומינימליסטי עם פריט אחד בולט, גוונים שקטים, בדים טבעיים.",
    "profile.avoid_label": "ממה עדיף להימנע",
    "profile.avoid_placeholder": "למשל: צהוב, כתפיות דקות, פוליאסטר",
    "profile.reset_average": "מילוי מידות ממוצעות",
    "profile.save_fit": "שמירת מידות",
    "profile.saved_toast": "המידות נשמרו — ההמלצות עודכנו.",
    "profile.reset_toast": "אופס לממוצע — לא לשכוח לשמור.",

    "vibe.Everyday": "יומיומי",
    "vibe.Smart": "אלגנטי",
    "vibe.Night out": "ערב ויציאה",
    "vibe.Minimalist": "מינימליסטי",
    "vibe.Streetwear": "סטריט",

    "budget.eyebrow": "התקציב",
    "budget.title": "תקציב ללוק",
    "budget.spend_label": "סכום",
    "budget.note": "המחירים מוצגים במטבע שבחרת בהגדרות. השאירו ריק לקנייה בלי תקרת תקציב.",
    "budget.clear": "איפוס תקציב",
    "budget.save": "שמירת תקציב",
    "budget.set_toast": "התקציב עודכן ל-{amount}.",
    "budget.cleared_toast": "התקציב אופס.",

    "settings.eyebrow_visitor": "העדפות",
    "settings.title_visitor": "חנויות ואזור",
    "settings.eyebrow_owner": "הגדרות בעלים",
    "settings.title_owner": "סטודיו וחנויות",
    "settings.tab_shops": "חנויות",
    "settings.tab_engine": "סטיילינג והדמיה",
    "settings.tab_region": "אזור ושפה",
    "settings.region_label": "אזור, מטבע ושפה",
    "settings.country_label": "מדינת קנייה",
    "settings.currency_label": "מטבע תצוגה",
    "settings.language_label": "שפת ממשק",
    "settings.lang_he": "עברית",
    "settings.lang_en": "English",
    "settings.region_note": "ברירת מחדל: ישראל · ₪. החלפת מדינה מעדכנת את קטלוג החנויות.",
    "settings.plan_label": "תוכנית ומכסה יומית",
    "settings.plan_owner": "בעלים · ללא הגבלה",
    "settings.plan_owner_quota": "ללא הגבלה · שימוש בסטודיו היום: {used}/{limit} הדמיות",
    "settings.plan_tier": "תוכנית {tier}",
    "settings.plan_pro_early": "Ensemble Pro · גישה מוקדמת",
    "settings.plan_quota": "נותרו היום {mRem}/{mLim} הדמיות לוק · {cRem}/{cLim} הודעות",
    "settings.plans_btn": "Ensemble Pro",
    "settings.preferred_stores": "חנויות מועדפות",
    "settings.preferred_note_selected_one": "עדיפות ראשונה לחנות מועדפת אחת (ועובר לשאר החנויות המקומיות אם אין התאמה).",
    "settings.preferred_note_selected_many": "עדיפות ראשונה ל-{count} חנויות מועדפות (ועובר לשאר החנויות המקומיות אם אין התאמה).",
    "settings.preferred_note_all_one": "חיפוש בחנות אחת. סמנו מועדפות כדי לתת להן עדיפות.",
    "settings.preferred_note_all_many": "חיפוש בכל {count} החנויות. סמנו חנויות מועדפות כדי לתת להן עדיפות.",
    "settings.connected_shops": "חנויות מחוברות",
    "settings.add_custom_store": "הוספת חנות Shopify",
    "settings.vendor_domain_placeholder": "shop.example.com",
    "settings.vendor_name_placeholder": "שם חנות (אופציונלי)",
    "settings.add_btn": "הוספה",
    "settings.checking_btn": "בודק…",
    "settings.shopify_note": "אפשר להוסיף כל חנות Shopify עם קטלוג פתוח כדי לכלול אותה בחיפוש.",
    "settings.disconnect_title": "ניתוק חנות",
    "settings.owner_signin": "כניסת בעלים",
    "settings.owner_password_placeholder": "סיסמת בעלים",
    "settings.signin_btn": "כניסה",
    "settings.signing_in_btn": "מתחבר…",
    "settings.signed_in_owner": "מחובר כבעלים",
    "settings.signout_owner": "התנתקות (בעלים)",
    "settings.signing_out_btn": "מתנתק…",
    "settings.country_switched_toast": "החנויות הוחלפו ל{country} ({currency}).",
    "settings.currency_switched_toast": "המחירים מוצגים עכשיו ב-{currency}.",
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

    "plans.eyebrow": "Ensemble Pro",
    "plans.title_html": "סטיילינג <em>בקצב שלך.</em>",
    "plans.badge_current": "התוכנית שלך",
    "plans.badge_starter": "חינמית",
    "plans.badge_default": "ברירת מחדל",
    "plans.badge_recommended": "מומלץ",
    "plans.badge_active_early": "גישה מוקדמת · פעיל",
    "plans.free_name": "Free",
    "plans.pro_name": "Ensemble Pro",
    "plans.forever": "תמיד",
    "plans.per_month": "לחודש",
    "plans.mannequins_per_day": "הדמיות לוק ביום",
    "plans.messages_per_day": "הודעות סטיילינג ביום",
    "plans.free_feat_3": "חיפוש בחנויות בארץ ובארה״ב עם התאמת מידות אישית",
    "plans.free_feat_4": "הדמיות שכבר נוצרו תמיד זמינות מחדש בחינם",
    "plans.pro_feat_3": "שמירת לוקים ללא הגבלה",
    "plans.pro_feat_4": "כל החנויות בארץ ובארה״ב עם התאמת מידות אישית",
    "plans.upgrade_cta": "שדרוג ל-Pro — {price} לחודש",
    "plans.early_badge": "גישה מוקדמת",
    "plans.early_title": "הפתעה קטנה — Pro פתוח בחינם בתקופת ההשקה!",
    "plans.early_body": "התשלומים עדיין לא פתוחים, אז אפשר להפעיל את Ensemble Pro כבר עכשיו ב-{zero} — בלי כרטיס אשראי. השאירו מייל ונעדכן מראש לפני שמתחילים לחייב.",
    "plans.early_email_aria": "כתובת מייל לקבלת עדכון לפני תחילת התוכניות בתשלום",
    "plans.waitlist_placeholder": "you@example.com",
    "plans.unlock_free_btn": "הפעלת Pro בחינם",
    "plans.unlocking_btn": "מפעילים…",
    "plans.continue_without_email": "המשך ללא מייל",
    "plans.back_to_plans": "חזרה לתוכניות →",
    "plans.active_title": "Ensemble Pro (גישה מוקדמת) פעיל — {mannequins} הדמיות לוק ו-{messages} הודעות ביום!",
    "plans.active_sub_email": "נעדכן במייל לפני תחילת התוכניות בתשלום. היום: {mUsed} / {mLim} הדמיות · {cUsed} / {cLim} הודעות.",
    "plans.active_sub": "היום ב-Pro (גישה מוקדמת): {mUsed} / {mLim} הדמיות · {cUsed} / {cLim} הודעות. מתאפס מדי יום.",
    "plans.start_styling": "חוזרים לסטיילינג",
    "plans.unlocked_toast": "Ensemble Pro (גישה מוקדמת) הופעל!",
    "plans.unlock_failed_toast": "לא הצלחנו להפעיל את Ensemble Pro כרגע.",
    "plans.waitlist_invalid": "יש להזין כתובת מייל תקינה.",
    "plans.usage_owner": "מחובר כבעלים (ללא הגבלה). הדמיות באתר היום: {used} מתוך {limit}.",
    "plans.usage_shopper": "היום ב-Free: {mUsed} / {mLim} הדמיות לוק · {cUsed} / {cLim} הודעות סטיילינג. מתאפס מדי יום.",
    "plans.usage_pro": "היום ב-Ensemble Pro (גישה מוקדמת): {mUsed} / {mLim} הדמיות לוק · {cUsed} / {cLim} הודעות סטיילינג. מתאפס מדי יום.",
    "plans.usage_default": "תוכנית Free כוללת {mLim} הדמיות לוק ו-{cLim} הודעות סטיילינג ביום.",

    "ob.step_1_nav": "אזור ושפה",
    "ob.step_2_nav": "מידות",
    "ob.step_3_nav": "תקציב וסגנון",
    "ob.step_4_nav": "חנויות",
    "ob.skip_aria": "דילוג על ההיכרות",
    "ob.step1_eyebrow": "שלב 1 מתוך 4",
    "ob.step1_title_html": "ברוכים הבאים <em>לחדר המדידה.</em>",
    "ob.step1_sub": "כמה בחירות קצרות כדי שנתאים לך את החנויות, המטבע והגזרות — כ-25 שניות, ללא הרשמה.",
    "ob.where_label": "מאיפה קונים?",
    "ob.language_label": "שפה",
    "ob.country_il_name": "ישראל",
    "ob.country_il_sub": "₪ · חנויות בארץ ורשתות מקומיות",
    "ob.country_us_name": "ארצות הברית",
    "ob.country_us_sub": "$ · חנויות בארה״ב",
    "ob.shopping_for": "מחפשים בגדים ל...",
    "ob.gender_female": "נשים",
    "ob.gender_male": "גברים",
    "ob.gender_neutral": "יוניסקס",
    "ob.age_range": "טווח גילאים",
    "ob.step2_eyebrow": "שלב 2 מתוך 4",
    "ob.step2_title_html": "מדייקים את <em>הגזרה שלך.</em>",
    "ob.step2_sub": "הכול כאן אופציונלי — מלאו רק מה שנוח ודלגו על השאר.",
    "ob.fit_label": "גזרה מועדפת",
    "ob.fit_fitted": "צמודה",
    "ob.fit_regular": "רגילה",
    "ob.fit_relaxed": "משוחררת",
    "ob.shoe_size": "מידת נעליים",
    "ob.measurements": "מידות גוף",
    "ob.in_unit": "ב{unit}",
    "ob.step3_eyebrow": "שלב 3 מתוך 4",
    "ob.step3_title_html": "מגדירים <em>ווייב ותקציב.</em>",
    "ob.step3_sub": "נרכיב לוקים שלמים מתחת לתקציב הזה ונתאים בול לסגנון שלך.",
    "ob.budget_label": "תקציב ללוק",
    "ob.vibe_label": "הסגנון שלך",
    "ob.pick_1_2": "אופציונלי · בחרו 1–2",
    "ob.step4_eyebrow": "שלב 4 מתוך 4",
    "ob.step4_title_html": "החנויות <em>המועדפות שלך.</em>",
    "ob.stores_label": "חנויות מועדפות",
    "ob.stores_selected": "נבחרו {count}",
    "ob.stores_all_count": "כל {count} החנויות",
    "ob.stores_all": "כל החנויות",
    "ob.stores_note": "בחרו חנויות מועדפות למטה, או השאירו ריק לחיפוש בכל {count} החנויות.",
    "ob.stores_note_generic": "בחרו חנויות מועדפות למטה, או השאירו ריק לחיפוש בכל החנויות המקומיות.",
    "ob.back": "חזרה →",
    "ob.skip": "דילוג לעכשיו",
    "ob.next": "המשך ←",
    "ob.finish": "בואו נתחיל",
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
    "category.bottom": "חלק תחתון",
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
