Pod::Spec.new do |s|
  s.name = 'DocaFileExport'
  s.version = '1.0.0'
  s.summary = 'Export downloaded Doca files through the system document picker'
  s.homepage = 'https://github.com/workhold/doca'
  s.license = { :type => 'MIT' }
  s.author = 'Doca'
  s.source = { :git => 'https://github.com/workhold/doca.git' }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.4'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
