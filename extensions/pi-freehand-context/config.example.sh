# Example settings for pi-freehand. Copy this file to ~/.config/pi-freehand/config.sh.
# pi-freehand reads it with bash. $repo_extensions is the extensions folder of this repository.

# Extensions to load. pi-freehand always loads pi-freehand-context.
# Use a local path, builtin:<name>, npm:<package>, or git:<host>/<owner>/<repo>.
extensions=(
	builtin:mcp
	builtin:codemode
	npm:pi-web-access
	git:github.com/nicobailon/pi-subagents
	git:github.com/DietrichGebert/ponytail
	"$repo_extensions/pi-dream"
	"$repo_extensions/pi-simple-language-reminder"
	"$repo_extensions/pi-work-summary"
	# Add the extension of your model provider here if Pi does not include it.
)

# Tools that the model sees. Names that no extension registers are ignored.
tools="bash,codemode,web_search,fetch_content,get_search_content,dream_note,subagent"

# Optional: your own system prompt file.
# system_prompt="$HOME/.config/pi-freehand/SYSTEM.md"
