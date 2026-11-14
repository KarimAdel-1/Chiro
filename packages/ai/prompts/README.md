# Prompts

Versioned prompt files, loaded by the prompt registry (spec 02, task 5.1):

```
prompts/<prompt-id>/v1.md   front matter lists the variables; the body is the template
```

A prompt version is never edited once an agent uses it; changes go in a new `vN.md`. Editing a file here triggers the evaluation-fixtures hook.
