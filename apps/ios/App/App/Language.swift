import Foundation

/// The language the app speaks: the web app's, which it hands over as it starts
/// (docs/design/languages.md#用哪种). Till it first has, the system's, as the web app picks it: should the
/// app have words for it, else English.
enum Language {
    private static let KEY = "language"

    /// Its code, as the web app's `Language` has it: `zh`, `en`.
    static var code: String { UserDefaults.standard.string(forKey: KEY) ?? system }

    /// Keeps `code`, and has local mode's server speak it too; whether it changed.
    static func set(_ code: String) -> Bool {
        guard UserDefaults.standard.string(forKey: KEY) != code else { return false }
        UserDefaults.standard.set(code, forKey: KEY)
        speak()
        return true
    }

    /// Has local mode's server (`crates/ios`) speak the language: its failures go to the user.
    static func speak() { code.withCString(nexttodo_speak) }

    private static var system: String {
        let code = Locale(identifier: Locale.preferredLanguages.first ?? "en").language.languageCode?.identifier ?? "en"
        return folder(code) == nil ? "en" : code
    }

    /// The app's folder of words in the language `code`, `zh-Hans` for `zh`, should it have one.
    private static func folder(_ code: String) -> String? {
        Bundle.main.localizations.first { Locale(identifier: $0).language.languageCode?.identifier == code }
    }

    /// The app's words in it; in English where it has none, as on Android.
    static var bundle: Bundle { Bundle(path: Bundle.main.path(forResource: folder(code) ?? "en", ofType: "lproj")!)! }
}

/// The words of `key` (`Localizable.xcstrings`) in the app's language, `args` put in.
func tr(_ key: String, _ args: CVarArg...) -> String {
    String(format: Language.bundle.localizedString(forKey: key, value: nil, table: nil), locale: Locale(identifier: Language.code), arguments: args)
}
