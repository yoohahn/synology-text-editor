SHELL := /bin/sh

PKG_NAME := simpletexteditor
PKG_VERSION ?= 1.1.0
PKG_BUILD ?= 0001
SPK_VERSION := $(PKG_VERSION)-$(PKG_BUILD)

RELEASE_TAG := v$(SPK_VERSION)
GH_RELEASE_FLAGS ?=

DIST_DIR := dist
BUILD_DIR := build
STAGE_DIR := $(BUILD_DIR)/stage
SPK_FILE := $(DIST_DIR)/$(PKG_NAME)-$(SPK_VERSION).spk
SHA256 := $(shell if command -v shasum >/dev/null 2>&1; then echo "shasum -a 256"; else echo "sha256sum"; fi)

# Local tooling, installed on demand. A plain `make release` needs none of it.
VENV := .venv
VENV_STAMP := $(VENV)/.installed
NODE_STAMP := node_modules/.installed

# `all` relies on its steps running in the listed order, even with `make -j`.
.NOTPARALLEL:

.PHONY: all release test unit-test spk-test test-e2e dev clean icons screenshots github-release github-release-check

# Everything for a release: icons, package, all tests and README screenshots.
# The package is built once, so the tested .spk is the one left in dist/.
all: clean icons test test-e2e screenshots
	@echo "Release ready: $(SPK_FILE)"
	@cat "$(SPK_FILE).sha256"

# Run `all`, then publish the .spk and its checksum as a GitHub release (needs
# gh). Pass extra flags with e.g. GH_RELEASE_FLAGS=--draft.
github-release: github-release-check all
	sh tools/github-release.sh publish "$(RELEASE_TAG)" "$(SPK_FILE)" $(GH_RELEASE_FLAGS)

# Fail early, before the full build, if the release cannot be published.
github-release-check:
	@sh tools/github-release.sh check "$(RELEASE_TAG)"

# Build an installable DSM 7 package (.spk) without any external build tooling.
release:
	@rm -rf "$(STAGE_DIR)"
	@mkdir -p "$(STAGE_DIR)/package" "$(STAGE_DIR)/spk/scripts" "$(STAGE_DIR)/spk/conf" "$(DIST_DIR)"
	@cp -R package/ui "$(STAGE_DIR)/package/ui"
	@find "$(STAGE_DIR)/package" -name '.DS_Store' -delete
	# Versioned asset URLs keep browsers from running cached files after an upgrade.
	@for file in index.html js/app.js; do \
		sed 's/@VERSION@/$(SPK_VERSION)/g' "package/ui/$$file" > "$(STAGE_DIR)/package/ui/$$file" || exit 1; \
	done
	@COPYFILE_DISABLE=1 tar --format ustar -czf "$(STAGE_DIR)/spk/package.tgz" -C "$(STAGE_DIR)/package" ui
	@sed 's/@VERSION@/$(SPK_VERSION)/g' spk/INFO > "$(STAGE_DIR)/spk/INFO"
	@cp spk/conf/privilege "$(STAGE_DIR)/spk/conf/privilege"
	@cp spk/scripts/* "$(STAGE_DIR)/spk/scripts/"
	@chmod 755 "$(STAGE_DIR)/spk/scripts/"*
	@cp assets/package/PACKAGE_ICON.PNG "$(STAGE_DIR)/spk/PACKAGE_ICON.PNG"
	@cp assets/package/PACKAGE_ICON_256.PNG "$(STAGE_DIR)/spk/PACKAGE_ICON_256.PNG"
	@chmod 644 "$(STAGE_DIR)/spk/INFO" "$(STAGE_DIR)/spk/package.tgz" "$(STAGE_DIR)/spk/conf/privilege" \
		"$(STAGE_DIR)/spk/PACKAGE_ICON.PNG" "$(STAGE_DIR)/spk/PACKAGE_ICON_256.PNG"
	@rm -f "$(SPK_FILE)"
	# DSM's Package Center expects an *uncompressed* ustar archive for the
	# outer .spk, with INFO as the first entry. A gzip-compressed outer tar
	# (or macOS PAX format) is rejected as "Invalid file format".
	@COPYFILE_DISABLE=1 tar --format ustar -cf "$(SPK_FILE)" -C "$(STAGE_DIR)/spk" \
		INFO package.tgz scripts conf PACKAGE_ICON.PNG PACKAGE_ICON_256.PNG
	@cd "$(DIST_DIR)" && $(SHA256) "$$(basename "$(SPK_FILE)")" > "$$(basename "$(SPK_FILE)").sha256"
	@echo "Built $(SPK_FILE)"
	@echo "SHA-256: $$(cut -d' ' -f1 "$(SPK_FILE).sha256")"

test: unit-test spk-test

unit-test:
	node --test tests/unit/*.test.mjs

spk-test: release
	sh tests/validate-spk.sh "$(SPK_FILE)"

test-e2e: release $(NODE_STAMP)
	pnpm exec playwright test

# Local development: serves the app with a mock File Station API and demo files.
dev:
	@node tests/helpers/mock-dsm-server.mjs --port 8787

$(VENV_STAMP): tools/requirements.txt
	python3 -m venv "$(VENV)"
	"$(VENV)/bin/python" -m pip install --quiet --disable-pip-version-check -r tools/requirements.txt
	@touch "$@"

$(NODE_STAMP): package.json pnpm-lock.yaml
	pnpm install --frozen-lockfile
	pnpm exec playwright install chromium
	@touch "$@"

icons: $(VENV_STAMP)
	"$(VENV)/bin/python" tools/generate-icons.py

# Regenerate the README screenshots from the mock server (needs Playwright).
screenshots: $(NODE_STAMP)
	node tools/screenshots.mjs

clean:
	rm -rf "$(BUILD_DIR)" "$(DIST_DIR)" test-results playwright-report
