.DEFAULT_GOAL := help

NODE   ?= node
NPM    ?= npm
PYTHON ?= python3
HOST   ?= 127.0.0.1
PORT   ?= 8765

.PHONY: help install build build-check test test-src test-artifact \
        test-node22 test-node24 ci check serve open size status clean rebuild

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

# --- Setup & Build ---

install: ## Install pinned devDependencies (esbuild)
	$(NPM) ci

build: ## Generate standalone index.html from src/
	$(NPM) run build

build-check: ## Verify committed index.html matches src/
	$(NPM) run build:check

# --- Testing & Verification ---

test: ## Run all source and artifact regression tests
	$(NPM) test

test-src: ## Run ES module tests against src/ only
	$(NODE) --test test/geometry-exports.test.mjs

test-artifact: ## Run standalone index.html artifact tests only
	$(NODE) --test test/artifact.test.mjs

test-node22: ## Run full test suite on Node 22 (CI target)
	npx -y node@22 --test 'test/*.test.mjs'

test-node24: ## Run full test suite on Node 24
	npx -y node@24 --test 'test/*.test.mjs'

ci: build-check test ## Mirror CI checks (build freshness + all tests)

check: ci ## Alias for ci

# --- Local Preview & Offline ---

serve: ## Serve index.html locally at http://$(HOST):$(PORT)/index.html
	@echo "Serving http://$(HOST):$(PORT)/index.html"
	$(PYTHON) -m http.server $(PORT) --bind $(HOST)

open: ## Open standalone index.html directly via file://
	@if command -v open >/dev/null 2>&1; then open index.html; \
	elif command -v xdg-open >/dev/null 2>&1; then xdg-open index.html; \
	else echo "Open $(CURDIR)/index.html in your browser."; fi

# --- Inspection & Maintenance ---

size: ## Show line and byte counts for index.html and src/
	@echo "--- index.html ---"
	@wc -lc index.html
	@echo "--- src/ ---"
	@find src -type f | sort | xargs wc -l

status: ## Show git status and diff stat against main
	git status -sb
	git diff --stat main

clean: ## Remove node_modules/
	rm -rf node_modules

rebuild: clean install build ci ## Clean install, rebuild index.html, and run CI checks
