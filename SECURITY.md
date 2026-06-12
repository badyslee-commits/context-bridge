# Security Policy

## Sensitive Data

Context Bridge stores local recovery data under `.agent/context-bridge/`. It can contain truncated prompts, command lines, tool responses, Git status, and file names.

Do not commit or share these runtime files. The initializer adds them to `.agent/.gitignore`, but users should verify ignore rules before publishing a repository.

Do not place credentials or secrets in prompts, command arguments, or tracked snapshots.

## Reporting

Open a private security advisory on the GitHub repository when possible. Do not include real credentials, proprietary source, or unredacted recovery files.
