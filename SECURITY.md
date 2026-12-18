# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

Use GitHub's private reporting: go to the [Security tab](https://github.com/kaldmax/crawlscope/security) of this repository and choose **Report a vulnerability**. Include the steps to reproduce it and the version or commit you tested.

You should get a reply within a week. Once a fix is released, the report can be published with credit to you, if you want it.

## What is in scope

CrawlScope loads pages from websites it does not control, so the most important areas are:

- crawled content that can run code in the app, read local files, or reach the IPC bridge (`src/main/preload.js`)
- crawled content that can influence the AI assistant into taking actions (the Claude and Codex command-line tools run with tools disabled or read-only)
- credentials the app stores: the PostgreSQL connection and the Google sign-in, both encrypted with the operating system's keychain
- exported files (CSV, HTML, PDF reports) that could carry harmful content from a crawled page

## Supported versions

Only the latest release receives security fixes.
