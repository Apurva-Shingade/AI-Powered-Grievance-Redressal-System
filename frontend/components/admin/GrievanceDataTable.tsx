"use client";

import { useMemo, useState } from "react";
import {
  flexRender,
  type ColumnFiltersState,
  type SortingState,
} from "@tanstack/react-table";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import { ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { formatCivicDateShort } from "@/lib/grievance-store";
import { useDebounce } from "@/hooks/use-debounce";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface OfficerGrievance {
  id: number;
  description: string;
  category: string;
  priority: string;
  region: string;
  latitude: number | null;
  longitude: number | null;
  solution: string;
  status: string;
  created_at: string;
  user_id: number;
}

interface GrievanceDataTableProps {
  data: OfficerGrievance[];
  onStatusChange: (id: number, newStatus: string) => void;
  onInspect: (grievance: OfficerGrievance) => void;
}

export default function GrievanceDataTable({
  data,
  onStatusChange,
  onInspect,
}: GrievanceDataTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [searchInput, setSearchInput] = useState("");
  const debouncedGlobalFilter = useDebounce(searchInput, 300);
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");

  const filteredData = useMemo(() => {
    return data.filter((g) => {
      const matchesStatus = statusFilter === "All" || g.status === statusFilter;
      const matchesPriority =
        priorityFilter === "All" ||
        (priorityFilter === "High"
          ? g.priority === "High" || g.priority === "Critical"
          : g.priority === priorityFilter);
      return matchesStatus && matchesPriority;
    });
  }, [data, statusFilter, priorityFilter]);

  const columns = useMemo<LegacyColumnDef<OfficerGrievance>[]>(
    () => [
      {
        accessorKey: "id",
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
            className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-[#525860] hover:text-[#14171A] cursor-pointer"
          >
            ID <ArrowUpDown className="size-3" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[#14171A]">
            #{row.original.id}
          </span>
        ),
      },
      {
        accessorKey: "category",
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
            className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-[#525860] hover:text-[#14171A] cursor-pointer"
          >
            Department <ArrowUpDown className="size-3" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[#14171A]">
            {row.original.category || "General"}
          </span>
        ),
      },
      {
        accessorKey: "priority",
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
            className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-[#525860] hover:text-[#14171A] cursor-pointer"
          >
            Priority <ArrowUpDown className="size-3" />
          </button>
        ),
        cell: ({ row }) => {
          const p = row.original.priority || "Medium";
          const isUrgent = p === "High" || p === "Critical";
          const style = isUrgent
            ? "border-[#FECDD3] bg-[#FFE4E6] text-[#9F1239]"
            : p === "Medium"
            ? "border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
            : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]";
          return (
            <span className={`font-mono text-[11px] font-medium px-2 py-0.5 rounded-[4px] border ${style}`}>
              {p}
            </span>
          );
        },
      },
      {
        accessorKey: "region",
        header: () => (
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#525860]">
            Locality
          </span>
        ),
        cell: ({ row }) => (
          <span className="text-xs text-[#525860]">{row.original.region || "Unknown"}</span>
        ),
      },
      {
        accessorKey: "description",
        header: () => (
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#525860]">
            Description
          </span>
        ),
        cell: ({ row }) => (
          <span className="block max-w-[280px] truncate text-sm text-[#14171A]" title={row.original.description}>
            {row.original.description}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: () => (
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#525860]">
            Status
          </span>
        ),
        cell: ({ row }) => (
          <select
            value={row.original.status}
            onChange={(e) => onStatusChange(row.original.id, e.target.value)}
            aria-label={`Update status for grievance ${row.original.id}`}
            className="h-7 rounded-[4px] border border-[#CBC7BC] bg-[#FAF9F6] px-2 text-xs font-medium text-[#14171A] cursor-pointer focus:border-[#154D3E] focus:outline-none"
          >
            <option value="Pending">Pending</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
          </select>
        ),
      },
      {
        accessorKey: "created_at",
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
            className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-[#525860] hover:text-[#14171A] cursor-pointer"
          >
            Date <ArrowUpDown className="size-3" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[#525860]">
            {row.original.created_at ? formatCivicDateShort(row.original.created_at) : "—"}
          </span>
        ),
      },
      {
        id: "actions",
        header: () => (
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#525860]">
            Plan
          </span>
        ),
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => onInspect(row.original)}
            className="h-7 px-2.5 rounded-[4px] border border-[#CBC7BC] bg-white hover:bg-[#14171A] hover:text-white hover:border-[#14171A] text-xs font-medium text-[#14171A] transition-colors cursor-pointer"
          >
            Inspect
          </button>
        ),
      },
    ],
    [onStatusChange, onInspect]
  );

  const table = useLegacyTable({
    data: filteredData,
    columns,
    state: {
      sorting,
      columnFilters,
      globalFilter: debouncedGlobalFilter,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setSearchInput,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: {
      pagination: {
        pageIndex: 0,
        pageSize: 20,
      },
    },
  });

  const hasFilters = searchInput || statusFilter !== "All" || priorityFilter !== "All";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-2.5 top-2.5 size-4 text-[#525860]" />
            <input
              placeholder="Search ID, description, area, category..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full h-9 pl-8 pr-3 rounded-[4px] border border-[#CBC7BC] bg-[#FAF9F6] text-xs text-[#14171A] focus:border-[#154D3E] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-9 rounded-[4px] border border-[#CBC7BC] bg-white px-2.5 text-xs font-medium text-[#14171A] focus:border-[#154D3E] focus:outline-none"
          >
            <option value="All">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label="Filter by priority"
            className="h-9 rounded-[4px] border border-[#CBC7BC] bg-white px-2.5 text-xs font-medium text-[#14171A] focus:border-[#154D3E] focus:outline-none"
          >
            <option value="All">All Priorities</option>
            <option value="High">High / Critical</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setStatusFilter("All");
                setPriorityFilter("All");
              }}
              className="inline-flex items-center gap-1 h-9 px-2.5 rounded-[4px] text-xs font-medium text-[#525860] hover:text-[#14171A] cursor-pointer"
            >
              <X className="size-3.5" /> Reset
            </button>
          )}
        </div>

        <span className="font-mono text-xs text-[#525860]">
          {table.getFilteredRowModel().rows.length} record(s)
        </span>
      </div>

      <div className="rounded-[4px] border border-[#DCD9D0] bg-white overflow-x-auto">
        <Table>
          <TableHeader className="bg-[#FAF9F6]">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-b border-[#DCD9D0]">
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className="divide-y divide-[#DCD9D0]">
            {table.getRowModel().rows.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id} className="hover:bg-[#FAF9F6] border-0">
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-28 text-center text-xs text-[#525860]">
                  <div className="space-y-2">
                    <p>No matching grievances found.</p>
                    {hasFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchInput("");
                          setStatusFilter("All");
                          setPriorityFilter("All");
                        }}
                        className="inline-flex h-7 items-center rounded border border-[#CBC7BC] bg-[#FAF9F6] px-2.5 text-xs font-semibold text-[#14171A] hover:bg-[#ECEAE3] cursor-pointer"
                      >
                        Clear Filters
                      </button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#525860]">
        <div className="font-mono">
          Page <strong className="text-[#14171A]">{table.getState().pagination.pageIndex + 1}</strong> of{" "}
          <strong className="text-[#14171A]">{Math.max(1, table.getPageCount())}</strong>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-[4px] border border-[#CBC7BC] bg-white hover:bg-[#ECEAE3] disabled:opacity-40 text-xs font-medium text-[#14171A] cursor-pointer"
          >
            <ChevronLeft className="size-3.5" /> Prev
          </button>
          <button
            type="button"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-[4px] border border-[#CBC7BC] bg-white hover:bg-[#ECEAE3] disabled:opacity-40 text-xs font-medium text-[#14171A] cursor-pointer"
          >
            Next <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
