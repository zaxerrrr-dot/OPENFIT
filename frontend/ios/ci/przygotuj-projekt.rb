# OpenFIT: doprowadza App.xcodeproj (z szablonu Capacitora) do stanu aplikacji – idempotentnie,
# można uruchamiać wiele razy (Linux w dockerze ruby + gem xcodeproj albo Mac: Ruby z Homebrew).
#   ruby frontend/ios/ci/przygotuj-projekt.rb            (z katalogu repo albo frontend/)
# Robi: pliki Swift aplikacji w targecie App, PrivacyInfo.xcprivacy w zasobach, App.entitlements
# (HealthKit), identyfikator pl.openfit (BUNDLE_ID=... zmienia), iOS 15.5, tylko iPhone,
# region pl, wersja (MARKETING_VERSION=..., BUILD_NUMBER=...).
require 'xcodeproj'

here = File.expand_path(File.dirname(__FILE__))
proj_path = File.join(here, '..', 'App', 'App.xcodeproj')
project = Xcodeproj::Project.open(proj_path)
target = project.targets.find { |t| t.name == 'App' } or abort 'brak targetu App'
group = project.main_group.find_subpath('App', false) or abort 'brak grupy App'

def file_ref(group, name)
  group.files.find { |f| f.path == name } || group.new_reference(name)
end

swift = %w[HealthFitCore.swift HabcoreHealthPlugin.swift MainViewController.swift]
swift.each do |name|
  abort "brak pliku App/#{name}" unless File.exist?(File.join(here, '..', 'App', 'App', name))
  ref = file_ref(group, name)
  target.source_build_phase.add_file_reference(ref, true)
end

privacy = file_ref(group, 'PrivacyInfo.xcprivacy')
target.resources_build_phase.add_file_reference(privacy, true)
file_ref(group, 'App.entitlements') # tylko odwołanie, nie zasób

bundle = ENV['BUNDLE_ID'].to_s.strip
bundle = 'pl.openfit' if bundle.empty?
abort "zły identyfikator: #{bundle}" unless bundle =~ /\A[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+\z/
version = ENV['MARKETING_VERSION'].to_s.strip
build = ENV['BUILD_NUMBER'].to_s.strip

target.build_configurations.each do |c|
  s = c.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = bundle
  s['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements'
  s['CODE_SIGN_STYLE'] = 'Automatic'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '15.5'
  s['TARGETED_DEVICE_FAMILY'] = '1'
  s['SWIFT_VERSION'] = '5.0'
  s['INFOPLIST_KEY_CFBundleDisplayName'] = 'OpenFIT'
  s['MARKETING_VERSION'] = version.empty? ? (s['MARKETING_VERSION'] || '0.1.0') : version
  s['MARKETING_VERSION'] = '0.1.0' if s['MARKETING_VERSION'] == '1.0'
  s['CURRENT_PROJECT_VERSION'] = build unless build.empty?
end
project.build_configurations.each { |c| c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.5' }

attrs = project.root_object.attributes['TargetAttributes'] ||= {}
ta = attrs[target.uuid] ||= {}
ta['ProvisioningStyle'] = 'Automatic'
ta['SystemCapabilities'] = { 'com.apple.HealthKit' => { 'enabled' => 1 } }

project.root_object.development_region = 'pl'
regions = project.root_object.known_regions
regions << 'pl' unless regions.include?('pl')

project.save
puts "App.xcodeproj gotowy: #{bundle}, iOS 15.5, HealthKit, #{swift.join(', ')}"
