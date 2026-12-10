//! The views that each kind of project must have.

/// The layout of a view: GraphQL `BOARD_LAYOUT`, `TABLE_LAYOUT`, `ROADMAP_LAYOUT`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Layout {
    Board,
    Table,
    Roadmap,
}

impl Layout {
    pub(super) fn graphql(self) -> &'static str {
        match self {
            Self::Board => "BOARD_LAYOUT",
            Self::Table => "TABLE_LAYOUT",
            Self::Roadmap => "ROADMAP_LAYOUT",
        }
    }
}

/// One view a project of a kind must have.
pub(super) struct ViewSpec {
    pub(super) name: &'static str,
    pub(super) layout: Layout,
    pub(super) filter: &'static str,
    pub(super) columns: &'static [&'static str],
}

const fn spec(
    name: &'static str,
    layout: Layout,
    filter: &'static str,
    columns: &'static [&'static str],
) -> ViewSpec {
    ViewSpec {
        name,
        layout,
        filter,
        columns,
    }
}

pub(super) const DELIVERY: &[ViewSpec] = &[
    spec(
        "Board",
        Layout::Board,
        "-type:Initiative,Epic",
        &["Title", "Agent", "Model"],
    ),
    spec(
        "Ready",
        Layout::Table,
        "is:open -is:blocked status:Todo -agent:Owner no:sub-issues-progress",
        &[
            "Title",
            "Status",
            "Milestone",
            "Agent",
            "Runtime",
            "Model",
            "Effort",
        ],
    ),
    spec(
        "Triage",
        Layout::Table,
        "status:Triage",
        &["Title", "Status", "Repository", "Milestone"],
    ),
    spec(
        "Needs you",
        Layout::Table,
        "is:open agent:Owner",
        &["Title", "Status", "Milestone", "Parent issue"],
    ),
    spec(
        "Requests",
        Layout::Table,
        "type:Feature",
        &["Title", "Status", "Repository", "Milestone"],
    ),
    spec(
        "All tasks",
        Layout::Table,
        "-type:Initiative,Epic",
        &[
            "Title",
            "Status",
            "Milestone",
            "Agent",
            "Runtime",
            "Model",
            "Effort",
            "Review agent",
            "Review runtime",
            "Review model",
            "Review effort",
        ],
    ),
    spec(
        "Tree",
        Layout::Table,
        "",
        &[
            "Title",
            "Status",
            "Milestone",
            "Sub-issues progress",
            "Agent",
        ],
    ),
];

pub(super) const PORTFOLIO: &[ViewSpec] = &[
    spec(
        "Initiatives",
        Layout::Table,
        "type:Initiative",
        &[
            "Title",
            "Status",
            "Sub-issues progress",
            "Start date",
            "Target date",
        ],
    ),
    spec(
        "Roadmap",
        Layout::Roadmap,
        "type:Initiative",
        &["Title", "Status", "Sub-issues progress"],
    ),
];
