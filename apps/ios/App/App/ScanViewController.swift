import AVFoundation
import UIKit

/// Scans a QR code whose text starts with `prefix`, others passed over, and gives the text to `done`;
/// closed, nil (docs/ios.md#扫码连接). Dark whatever the theme, as a camera's screen is.
final class ScanViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let prefix: String
    /// Gone once called: a code seen again as the screen goes gives nothing more.
    private var done: ((String?) -> Void)?
    private let session = AVCaptureSession()
    /// Starting and stopping the camera, which block, off the main thread.
    private let camera = DispatchQueue(label: "cn.juniexd.nexttodo.scan")
    private var opened = false
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    /// Dims what the camera sees but for the square to hold the code in.
    private let dim = CAShapeLayer()
    private let square = CAShapeLayer()
    private let hint = UILabel()
    private let failure = UIStackView()

    init(prefix: String, done: @escaping (String?) -> Void) {
        self.prefix = prefix
        self.done = done
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        overrideUserInterfaceStyle = .dark
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("made in code")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
        dim.fillRule = .evenOdd
        dim.fillColor = UIColor.black.withAlphaComponent(0.55).cgColor
        square.fillColor = nil
        square.strokeColor = UIColor.white.cgColor
        square.lineWidth = 2
        view.layer.addSublayer(dim)
        view.layer.addSublayer(square)
        hint.text = tr("scan_hint")
        hint.textColor = .white
        hint.font = .systemFont(ofSize: 15)
        hint.textAlignment = .center
        hint.numberOfLines = 0
        view.addSubview(hint)

        let close = UIButton(type: .system)
        close.setImage(UIImage(systemName: "xmark"), for: .normal)
        close.tintColor = .white
        close.accessibilityLabel = tr("close")
        close.addAction(UIAction { [weak self] _ in self?.finish(nil) }, for: .primaryActionTriggered)
        let title = UILabel()
        title.text = tr("scan_title")
        title.textColor = .white
        title.font = .systemFont(ofSize: 18, weight: .medium)
        let bar = UIStackView(arrangedSubviews: [close, title])
        bar.alignment = .center
        bar.spacing = 4
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)

        failure.axis = .vertical
        failure.alignment = .center
        failure.spacing = 8
        failure.isHidden = true
        failure.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(failure)

        NSLayoutConstraint.activate([
            close.widthAnchor.constraint(equalToConstant: 44),
            close.heightAnchor.constraint(equalToConstant: 44),
            bar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 4),
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 4),
            failure.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            failure.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            failure.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -64),
        ])
        start()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let side = min(min(bounds.width, bounds.height) * 0.62, 260)
        let hole = UIBezierPath(roundedRect: CGRect(x: bounds.midX - side / 2, y: bounds.midY - side / 2, width: side, height: side), cornerRadius: 20)
        // In place at once as the screen turns, not sliding there after it.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        preview.frame = bounds
        let dimmed = UIBezierPath(rect: bounds)
        dimmed.append(hole)
        dim.path = dimmed.cgPath
        square.path = hole.cgPath
        let width = bounds.width - 64
        hint.frame = CGRect(x: 32, y: bounds.midY + side / 2 + 24, width: width, height: hint.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
        // What the camera sees, the right way up as the screen turns: their orientations are numbered alike.
        if let orientation = view.window?.windowScene?.interfaceOrientation, let turned = AVCaptureVideoOrientation(rawValue: orientation.rawValue) {
            preview.connection?.videoOrientation = turned
        }
    }

    /// Asks for the camera the first time, then opens it; told no, says so.
    private func start() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: open()
        case .notDetermined: AVCaptureDevice.requestAccess(for: .video) { _ in DispatchQueue.main.async { self.start() } }
        default: fail(denied: true)
        }
    }

    private func open() {
        guard !opened else { return }
        opened = true
        camera.async { [self] in
            // Every iPhone and iPad has a camera at the back; the simulator has none.
            guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device) else {
                return DispatchQueue.main.async { self.fail(denied: false) }
            }
            let output = AVCaptureMetadataOutput()
            session.beginConfiguration()
            session.addInput(input)
            session.addOutput(output)
            // Only once the output is in the session does it know which kinds it can read.
            output.metadataObjectTypes = [.qr]
            output.setMetadataObjectsDelegate(self, queue: .main)
            session.commitConfiguration()
            session.startRunning()
        }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        let texts = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
        if let text = texts.first(where: { $0.hasPrefix(prefix) }) { finish(text) }
    }

    private func finish(_ text: String?) {
        guard let done else { return }
        self.done = nil
        camera.async { self.session.stopRunning() }
        dismiss(animated: true) { done(text) }
    }

    /// In place of the viewfinder: the camera may not be used, `denied` by the user, who can change it
    /// in the system's settings.
    private func fail(denied: Bool) {
        [dim, square].forEach { $0.isHidden = true }
        hint.isHidden = true
        let title = UILabel()
        title.text = tr("camera_unavailable")
        title.textColor = .white
        title.font = .systemFont(ofSize: 17, weight: .medium)
        failure.addArrangedSubview(title)
        failure.isHidden = false
        guard denied else { return }
        let detail = UILabel()
        detail.text = tr("camera_allow")
        detail.textColor = UIColor.white.withAlphaComponent(0.7)
        detail.font = .systemFont(ofSize: 14)
        detail.textAlignment = .center
        detail.numberOfLines = 0
        var look = UIButton.Configuration.filled()
        look.title = tr("open_settings")
        look.cornerStyle = .capsule
        // The app's colour in its dark theme, as the page has it by default (apps/web/src/styles/base.css).
        look.baseBackgroundColor = UIColor(red: 0x8B / 255, green: 0xD6 / 255, blue: 0xB6 / 255, alpha: 1)
        look.baseForegroundColor = UIColor(red: 0, green: 0x38 / 255, blue: 0x27 / 255, alpha: 1)
        look.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 24, bottom: 10, trailing: 24)
        let settings = UIButton(configuration: look, primaryAction: UIAction { _ in
            UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!)
        })
        failure.addArrangedSubview(detail)
        failure.setCustomSpacing(20, after: detail)
        failure.addArrangedSubview(settings)
    }
}
